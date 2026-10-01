/**
 * routes/email.js
 * Admin "Email Actions" — re-send the transactional emails for a registrant,
 * and chase every outstanding balance at once.
 *
 * Every action reads the registrant (and their payments) fresh from the
 * database at send time, so a re-sent email always reflects the record as it
 * stands now, not as it stood when the original was sent. The communications
 * desk is blind-copied on each one by emailService.
 */

const express = require('express');
const requireAuth = require('../middleware/clerkAuth');
const { query } = require('../config/db');
const emailService = require('../services/emailService');

const router = express.Router();

// Protect with admin auth
router.use(requireAuth);

/** Load a registrant by id, or send a 404 and return null. */
async function loadRegistrant(res, id) {
  const [rows] = await query('SELECT * FROM registrants WHERE id = ?', [id]);
  if (!rows.length) {
    res.status(404).json({ error: 'Registrant not found.' });
    return null;
  }
  return rows[0];
}

/**
 * Resend failures must not surface as a generic 500 — the admin needs to know
 * the mail was rejected and why, so it comes back as a 502 with the reason.
 */
function mailError(res, err) {
  console.error('[Email Action]', err.message);
  return res.status(502).json({ error: `Email could not be sent. ${err.message}` });
}

/**
 * POST /api/email/resend-confirmation/:registrantId
 * Registration confirmation. The template branches on the live balance, so this
 * shows "payment pending" or "paid in full" according to the current record.
 */
router.post('/resend-confirmation/:registrantId', async (req, res, next) => {
  try {
    const registrant = await loadRegistrant(res, req.params.registrantId);
    if (!registrant) return undefined;

    await emailService.sendRegistrationConfirmation(registrant);
    return res.json({
      success: true,
      message: `Registration email sent to ${registrant.email}.`,
      sentTo: registrant.email,
      copiedTo: emailService.config.ARCHIVE_EMAIL,
    });
  } catch (err) {
    if (err.message?.startsWith('Resend:')) return mailError(res, err);
    return next(err);
  }
});

/**
 * POST /api/email/resend-payment/:registrantId
 * Payment confirmation for the most recent settled payment.
 */
router.post('/resend-payment/:registrantId', async (req, res, next) => {
  try {
    const registrant = await loadRegistrant(res, req.params.registrantId);
    if (!registrant) return undefined;

    const [payRows] = await query(
      `SELECT * FROM payments
       WHERE registrant_id = ? AND status = 'paid'
       ORDER BY paid_at DESC, created_at DESC LIMIT 1`,
      [req.params.registrantId]
    );

    if (!payRows.length) {
      return res.status(409).json({
        error: 'No confirmed payment on this registration yet. Use "Send Payment Reminder" instead.',
      });
    }

    await emailService.sendPaymentConfirmation(registrant, payRows[0]);
    return res.json({
      success: true,
      message: `Payment confirmation sent to ${registrant.email}.`,
      sentTo: registrant.email,
      copiedTo: emailService.config.ARCHIVE_EMAIL,
    });
  } catch (err) {
    if (err.message?.startsWith('Resend:')) return mailError(res, err);
    return next(err);
  }
});

/**
 * POST /api/email/payment-reminder/bulk
 * body: { registrantIds?: number[], minBalance?: number }
 *
 * Remind everyone who still owes money, in one action.
 *
 * This exists because sending them one at a time meant people were simply
 * missed — delegates reported never getting a reminder, and they were right:
 * none had been sent. Pass `registrantIds` to chase a chosen few, or omit it to
 * chase every unpaid, non-cancelled registration.
 *
 * Sends are sequential and spaced, because Resend rate-limits bursts and a
 * rejected send here is a delegate who goes unchased. One failure never stops
 * the run: every registrant gets its own result, so the admin can see exactly
 * who was reached and retry only the rest.
 *
 * Registered before the /:registrantId route below: Express matches in
 * definition order, and that pattern would otherwise capture "bulk" as an id.
 */
router.post('/payment-reminder/bulk', async (req, res, next) => {
  try {
    const { registrantIds, minBalance = 0.01 } = req.body || {};

    const conditions = [
      "COALESCE(registration_status, 'pending') <> 'cancelled'",
      'COALESCE(balance_due, grand_total - COALESCE(amount_paid, 0)) >= ?',
    ];
    const params = [Number(minBalance) || 0.01];

    if (Array.isArray(registrantIds) && registrantIds.length) {
      const ids = registrantIds.map((id) => parseInt(id, 10)).filter((id) => Number.isInteger(id) && id > 0);
      if (!ids.length) return res.status(422).json({ error: 'No valid registrant ids supplied.' });
      conditions.push(`id IN (${ids.map(() => '?').join(',')})`);
      params.push(...ids);
    }

    const [targets] = await query(
      `SELECT * FROM registrants WHERE ${conditions.join(' AND ')} ORDER BY registration_ref`,
      params
    );

    if (!targets.length) {
      return res.json({ success: true, attempted: 0, sent: 0, failed: 0, results: [],
        message: 'Nobody has an outstanding balance — no reminders were sent.' });
    }

    const results = [];
    for (const registrant of targets) {
      const balance = Math.max(0, Number(
        registrant.balance_due ?? (Number(registrant.grand_total || 0) - Number(registrant.amount_paid || 0))
      ));
      try {
        await emailService.sendPaymentReminder(registrant);
        results.push({
          id: registrant.id, ref: registrant.registration_ref,
          email: registrant.email, balance, sent: true,
        });
      } catch (err) {
        console.error(`[Email Action] bulk reminder failed for ${registrant.registration_ref}:`, err.message);
        results.push({
          id: registrant.id, ref: registrant.registration_ref,
          email: registrant.email, balance, sent: false, error: err.message,
        });
      }
      // Stay inside Resend's rate limit; the run is a background admin action,
      // so a few seconds across fifty delegates costs nothing.
      await new Promise((resolve) => setTimeout(resolve, 600));
    }

    const sent = results.filter((r) => r.sent).length;
    return res.json({
      success: true,
      attempted: results.length,
      sent,
      failed: results.length - sent,
      results,
      message: `${sent} of ${results.length} payment reminder(s) sent.`,
    });
  } catch (err) {
    return next(err);
  }
});

/**
 * POST /api/email/payment-reminder/:registrantId
 * Nudge a registrant who still owes money. Refused when nothing is outstanding,
 * so an admin cannot accidentally chase someone who has already paid.
 */
router.post('/payment-reminder/:registrantId', async (req, res, next) => {
  try {
    const registrant = await loadRegistrant(res, req.params.registrantId);
    if (!registrant) return undefined;

    const balance = Math.max(0, Number(
      registrant.balance_due ?? (Number(registrant.grand_total || 0) - Number(registrant.amount_paid || 0))
    ));

    if (balance <= 0) {
      return res.status(409).json({
        error: 'This registration has no outstanding balance — no reminder is due.',
      });
    }

    await emailService.sendPaymentReminder(registrant);
    return res.json({
      success: true,
      message: `Payment reminder for $${balance.toFixed(2)} sent to ${registrant.email}.`,
      sentTo: registrant.email,
      copiedTo: emailService.config.ARCHIVE_EMAIL,
    });
  } catch (err) {
    if (err.message?.startsWith('Resend:')) return mailError(res, err);
    return next(err);
  }
});

/**
 * GET /api/email/status
 * Lets the admin panel show which address mail leaves from, where copies go,
 * and whether a real Resend key is configured at all.
 */
router.get('/status', (req, res) => {
  const { FROM, ARCHIVE_EMAIL, ADMIN_EMAIL, REPLY_TO, live } = emailService.config;
  return res.json({ from: FROM, archiveTo: ARCHIVE_EMAIL, adminTo: ADMIN_EMAIL, replyTo: REPLY_TO, live });
});

module.exports = router;
