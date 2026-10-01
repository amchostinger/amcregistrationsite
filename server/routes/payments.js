/**
 * routes/payments.js
 * POST /api/payments/initiate        — Start a Paynow payment
 * GET  /api/payments/balance/:ref    — Read a balance from an emailed pay link
 * POST /api/payments/pay-link/:ref   — Pay a balance from an emailed pay link
 * GET  /api/payments/poll/:paymentId — Poll payment status
 * POST /api/payments/proof           — Upload proof of a bank transfer
 * POST /api/payments/paynow-result   — Paynow webhook (IPN)
 */

const express = require('express');
const { body, validationResult } = require('express-validator');

const { query } = require('../config/db');
const paynowService = require('../services/paynowService');
const emailService = require('../services/emailService');
const { recalculateRegistrantTotals, syncRegistrantFinancials } = require('../services/registrationService');
const { receiveProof, proofUrl } = require('../middleware/proofUpload');
const { findByPayLink } = require('../services/payLinkService');

const router = express.Router();

// ─── POST /api/payments/initiate ─────────────────────────────────────────────

const initiateValidation = [
  body('registrantId').isInt({ min: 1 }).withMessage('Valid registrantId required'),
  body('paymentMethod').isIn(['ecocash','telecash','visa','mastercard','paynow','bank']).withMessage('Invalid payment method'),
  body('currency').optional().isIn(['USD','ZWL']),
  body('phone').optional().trim().isLength({ max: 30 }),
];

router.post('/initiate', initiateValidation, async (req, res, next) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(422).json({ errors: errors.array() });

    const { registrantId, paymentMethod, currency = 'USD', phone } = req.body;
    const clientBaseUrl = req.headers.origin || process.env.CLIENT_URL || 'http://localhost:5173';
    const serverBaseUrl = process.env.SERVER_URL || `${req.protocol}://${req.get('host')}` || 'http://localhost:5000';

    // Fetch registrant
    const [rows] = await query('SELECT * FROM registrants WHERE id = ?', [registrantId]);
    if (!rows.length) return res.status(404).json({ error: 'Registrant not found.' });
    const registrant = rows[0];

    if (registrant.payment_status === 'paid') {
      return res.status(409).json({ error: 'This registration has already been paid.' });
    }

    // Telecash pushes a USSD prompt straight to the handset, so it needs the
    // number up front. EcoCash redirects to Paynow, which collects it there.
    if (paymentMethod === 'telecash' && !phone) {
      return res.status(422).json({ error: 'Phone number is required for Telecash payments.' });
    }

    // Recalculate totals to ensure the amount requested is authoritative
    const totals = await recalculateRegistrantTotals({ id: registrant.id });
    const amount = Math.max(0, totals.balanceDue);

    if (amount <= 0) {
      return res.status(409).json({ error: 'No outstanding balance due for this registration.' });
    }

    const result = await openPaymentAttempt({
      registrant, amount, currency, paymentMethod, phone,
      clientBaseUrl, serverBaseUrl,
    });

    return res.json({ success: true, ...result });
  } catch (err) {
    if (err.statusCode) return res.status(err.statusCode).json({ success: false, error: err.message });
    return next(err);
  }
});

/**
 * Open a payment attempt for a registrant and hand back what the browser needs
 * to complete it.
 *
 * Shared by the in-registration payment step and the emailed pay link, so both
 * record money the same way and the Paynow callback has one shape of row to
 * credit. The payment row is written *before* Paynow is called: if the gateway
 * then fails we have something to mark failed, and if it succeeds but the
 * delegate never comes back, the IPN still finds a row to settle.
 *
 * Errors carry a `statusCode` so each caller can pass the gateway's verdict
 * through to the delegate rather than flattening it into a 500.
 *
 * @param {object} opts
 * @param {object} opts.registrant
 * @param {number} opts.amount        — Already validated against the balance
 * @param {string} opts.currency
 * @param {string} opts.paymentMethod — 'bank' settles by hand; the rest go to Paynow
 * @param {string} [opts.phone]
 * @param {string} opts.clientBaseUrl
 * @param {string} opts.serverBaseUrl
 * @returns {Promise<{paymentId:number, redirectUrl:string|null, pollUrl:string|null}>}
 */
async function openPaymentAttempt({
  registrant, amount, currency, paymentMethod, phone, clientBaseUrl, serverBaseUrl,
}) {
  const reference = `${registrant.registration_ref}-${Date.now()}`;

  // A bank transfer never touches Paynow — it is reconciled from the slip the
  // delegate uploads, so the row is simply opened and left pending.
  if (paymentMethod === 'bank') {
    const [result] = await query(
      `INSERT INTO payments (registrant_id, paynow_poll_url, paynow_reference, amount, currency, payment_method, status)
       VALUES (?, NULL, ?, ?, ?, ?, 'pending')`,
      [registrant.id, reference, amount, currency, paymentMethod]
    );
    return { paymentId: result.insertId, redirectUrl: null, pollUrl: null };
  }

  if (!process.env.PAYNOW_INTEGRATION_ID ||
      process.env.PAYNOW_INTEGRATION_ID === 'your_integration_id' ||
      !process.env.PAYNOW_INTEGRATION_KEY ||
      process.env.PAYNOW_INTEGRATION_KEY === 'your_integration_key') {
    const err = new Error('Payment gateway is not configured. Please contact support.');
    err.statusCode = 503;
    throw err;
  }

  const [inserted] = await query(
    `INSERT INTO payments (registrant_id, paynow_reference, amount, currency, payment_method, status)
     VALUES (?, ?, ?, ?, ?, 'pending')`,
    [registrant.id, reference, amount, currency, paymentMethod]
  );
  const paymentId = inserted.insertId;

  let paynowResult;
  try {
    paynowResult = await paynowService.initiatePayment({
      registrant, amount, currency, paymentMethod,
      phone: phone || null,
      paymentId, reference,
      clientUrl: clientBaseUrl,
      serverUrl: serverBaseUrl,
    });
  } catch (gatewayError) {
    console.error('[Paynow Error]', gatewayError.message);
    // Recording the failure must never mask it: if this write fails the
    // delegate should still get the 502 below, not an opaque 500.
    await query(
      `UPDATE payments SET status = 'failed', paynow_status_raw = ? WHERE id = ?`,
      [String(gatewayError.message || 'Unknown gateway error').slice(0, 1000), paymentId]
    ).catch((dbErr) => console.error('[Paynow Error] could not record failure:', dbErr.message));

    const err = new Error('Payment gateway is temporarily unavailable. Please try again in a moment or choose bank transfer.');
    err.statusCode = 502;
    throw err;
  }

  await query(
    `UPDATE payments SET paynow_poll_url = ?, status = 'pending' WHERE id = ?`,
    [paynowResult.pollUrl || null, paymentId]
  );

  return {
    paymentId,
    redirectUrl: paynowResult.redirectUrl,
    pollUrl: paynowResult.pollUrl,
  };
}


// ─── Emailed pay link ────────────────────────────────────────────────────────

/**
 * Resolve a pay link to a registrant and their live balance, or send the right
 * refusal and return null.
 *
 * A bad reference and a bad token both come back as the same 404: the caller
 * must not be able to tell a real registration with a wrong token from one that
 * does not exist, or the link becomes a way to confirm who is registered.
 */
async function resolvePayLink(req, res) {
  const registrant = await findByPayLink(req.params.ref, req.query.t || req.body?.t);
  if (!registrant) {
    res.status(404).json({ error: 'This payment link is not valid. Please use the link in your most recent email, or contact us.' });
    return null;
  }

  // The balance is recomputed from the fee table and the payments ledger rather
  // than read off the row, so a delegate never pays a figure that went stale
  // when fees changed or an admin recorded a transfer by hand.
  const totals = await recalculateRegistrantTotals({ id: registrant.id });
  return { registrant, totals };
}

/**
 * GET /api/payments/balance/:ref?t=<token>
 *
 * What the pay page shows before any money moves. Deliberately narrow: the
 * delegate's own name and what they owe, and nothing else off the row — no
 * phone, no address, no delegate roster — because this endpoint needs no login
 * and its token may sit in a forwarded email for months.
 */
router.get('/balance/:ref', async (req, res, next) => {
  try {
    const resolved = await resolvePayLink(req, res);
    if (!resolved) return undefined;
    const { registrant, totals } = resolved;

    return res.json({
      ref: registrant.registration_ref,
      firstName: registrant.first_name,
      lastName: registrant.last_name,
      category: registrant.category,
      grandTotal: Number(totals.grandTotal),
      amountPaid: Number(totals.amountPaid),
      balanceDue: Math.max(0, Number(totals.balanceDue)),
      settled: Math.max(0, Number(totals.balanceDue)) <= 0,
      currency: 'USD',
    });
  } catch (err) {
    return next(err);
  }
});

const payLinkValidation = [
  body('paymentMethod').isIn(['ecocash','telecash','visa','mastercard','paynow','bank']).withMessage('Invalid payment method'),
  body('currency').optional().isIn(['USD','ZWL']),
  body('phone').optional().trim().isLength({ max: 30 }),
  body('amount').optional().isFloat({ min: 1 }).withMessage('Amount must be at least 1'),
];

/**
 * POST /api/payments/pay-link/:ref
 * body: { t, paymentMethod, amount?, currency?, phone? }
 *
 * Start a payment from the emailed link. `amount` is optional — omitted, the
 * delegate settles the lot; supplied, they pay an instalment. Either way the
 * figure is clamped to the balance computed here, never taken on trust from the
 * browser: the ledger accumulates payments, so a part payment reconciles on its
 * own and the next reminder chases only what is left.
 */
router.post('/pay-link/:ref', payLinkValidation, async (req, res, next) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(422).json({ errors: errors.array() });

    const resolved = await resolvePayLink(req, res);
    if (!resolved) return undefined;
    const { registrant, totals } = resolved;

    const balance = Math.max(0, Number(totals.balanceDue));
    if (balance <= 0) {
      return res.status(409).json({ error: 'This registration is already paid in full. Nothing is outstanding.' });
    }

    const { paymentMethod, currency = 'USD', phone } = req.body;

    if (paymentMethod === 'telecash' && !phone) {
      return res.status(422).json({ error: 'Phone number is required for Telecash payments.' });
    }

    // Round to cents before comparing, so a browser sending 399.999 cannot be
    // treated as short of a 400.00 balance and leave a one-cent remainder that
    // keeps the registration unconfirmed.
    const requested = req.body.amount === undefined || req.body.amount === null || req.body.amount === ''
      ? balance
      : Math.round(Number(req.body.amount) * 100) / 100;

    if (!Number.isFinite(requested) || requested <= 0) {
      return res.status(422).json({ error: 'Enter an amount greater than zero.' });
    }

    const amount = Math.min(requested, balance);

    const result = await openPaymentAttempt({
      registrant,
      amount,
      currency,
      paymentMethod,
      phone,
      clientBaseUrl: req.headers.origin || process.env.CLIENT_URL || 'http://localhost:5173',
      serverBaseUrl: process.env.SERVER_URL || `${req.protocol}://${req.get('host')}`,
    });

    return res.json({
      success: true,
      ...result,
      amount,
      partial: amount < balance,
      balanceAfter: Math.max(0, Math.round((balance - amount) * 100) / 100),
    });
  } catch (err) {
    if (err.statusCode) return res.status(err.statusCode).json({ success: false, error: err.message });
    return next(err);
  }
});

// ─── GET /api/payments/poll/:paymentId ───────────────────────────────────────

router.get('/poll/:paymentId', async (req, res, next) => {
  try {
    const [payRows] = await query('SELECT * FROM payments WHERE id = ?', [req.params.paymentId]);
    if (!payRows.length) return res.status(404).json({ error: 'Payment record not found.' });

    const payment = payRows[0];

    // Already confirmed — no need to poll again
    if (payment.status === 'paid') {
      return res.json({ status: 'paid', paid: true });
    }

    if (!payment.paynow_poll_url) {
      return res.json({ status: payment.status, paid: false });
    }

    // Poll Paynow for latest status
    const paynowStatus = await paynowService.pollStatus(payment.paynow_poll_url);
    const rawStatus = paynowStatus.status?.toLowerCase() || 'pending';
    const isPaid = paynowStatus.paid === true || rawStatus === 'paid';

    // Update payment record
    if (isPaid) {
      await query(
        `UPDATE payments SET status = 'paid', paynow_status_raw = ?, paid_at = NOW() WHERE id = ?`,
        [paynowStatus.status || 'paid', payment.id]
      );

      // Update registrant financials and status based on cumulative payments
      // Re-derive from the ledger rather than adding this payment onto the
      // running total. Paynow retries its callback, and the poll endpoint can
      // race it, so the same payment may be settled twice — summing the 'paid'
      // rows gives the same answer however many times it runs, where an
      // increment would credit the money twice. It also means a part payment
      // leaves the registration 'pending' with the remainder still owed.
      await syncRegistrantFinancials(payment.registrant_id);

      // Fetch registrant for email
      const [regRows] = await query('SELECT * FROM registrants WHERE id = ?', [payment.registrant_id]);
      if (regRows.length) {
        const [updatedPayRows] = await query('SELECT * FROM payments WHERE id = ?', [payment.id]);
        Promise.all([
          emailService.sendPaymentConfirmation(regRows[0], updatedPayRows[0]),
          emailService.sendAdminPaymentNotification(regRows[0], updatedPayRows[0]),
        ]).catch((err) => console.error('[Email Error]', err.message));
      }
    } else {
      await query(
        `UPDATE payments SET status = ?, paynow_status_raw = ? WHERE id = ?`,
        [rawStatus, paynowStatus.status || rawStatus, payment.id]
      );
    }

    return res.json({ status: isPaid ? 'paid' : rawStatus, paid: isPaid });
  } catch (err) {
    next(err);
  }
});

// ─── POST /api/payments/proof ────────────────────────────────────────────────

/**
 * Proof of payment for a bank transfer.
 *
 * Paynow cannot collect a direct bank transfer, so those are settled by hand:
 * the delegate uploads the slip here and an admin confirms it on the dashboard.
 * Uploading changes no money — the payment stays 'pending' until a human says
 * otherwise — so this route needs no login, only the registration reference,
 * which is the same secret the delegate uses to look their registration up.
 *
 * multipart/form-data: proof=<file>, ref=<registration_ref>, paymentId=<id?>
 */
router.post('/proof', receiveProof, async (req, res, next) => {
  try {
    if (req.proofError) return res.status(400).json({ error: req.proofError });
    if (!req.file) return res.status(400).json({ error: 'No file received.' });

    const ref = String(req.body.ref || '').trim();
    if (!ref) return res.status(400).json({ error: 'Registration reference is required.' });

    const [regRows] = await query(
      'SELECT id, registration_ref, balance_due, grand_total FROM registrants WHERE registration_ref = ?',
      [ref]
    );
    if (!regRows.length) return res.status(404).json({ error: 'Registration not found.' });
    const registrant = regRows[0];

    const url = proofUrl(req.file.filename);
    const originalName = String(req.file.originalname || '').slice(0, 255);

    // Attach to the payment the delegate came from where we know it, otherwise
    // to their newest unsettled attempt. A reference alone must never be enough
    // to touch a payment belonging to somebody else, so the registrant is part
    // of every lookup.
    const requestedId = parseInt(req.body.paymentId, 10);
    let payment = null;

    if (Number.isInteger(requestedId) && requestedId > 0) {
      const [rows] = await query(
        'SELECT * FROM payments WHERE id = ? AND registrant_id = ?',
        [requestedId, registrant.id]
      );
      payment = rows[0] || null;
    }

    if (!payment) {
      const [rows] = await query(
        `SELECT * FROM payments WHERE registrant_id = ? AND status <> 'paid'
         ORDER BY created_at DESC LIMIT 1`,
        [registrant.id]
      );
      payment = rows[0] || null;
    }

    if (payment && payment.status === 'paid') {
      return res.status(409).json({ error: 'This payment has already been confirmed.' });
    }

    // Someone who emailed their slip before ever choosing a payment method has
    // no row to hang it on; record the transfer they are evidencing.
    if (!payment) {
      const amount = Math.max(0, Number(registrant.balance_due ?? registrant.grand_total ?? 0));
      const reference = `${registrant.registration_ref}-${Date.now()}`;
      const [result] = await query(
        `INSERT INTO payments (registrant_id, paynow_reference, amount, currency, payment_method, status,
                               proof_url, proof_filename, proof_uploaded_at)
         VALUES (?, ?, ?, 'USD', 'bank', 'pending', ?, ?, NOW())`,
        [registrant.id, reference, amount, url, originalName]
      );
      payment = { id: result.insertId, amount };
    } else {
      await query(
        `UPDATE payments SET proof_url = ?, proof_filename = ?, proof_uploaded_at = NOW() WHERE id = ?`,
        [url, originalName, payment.id]
      );
    }

    emailService
      .sendAdminProofUploadedNotification(registrant, { ...payment, proof_url: url })
      .catch((err) => console.error('[Email Error]', err.message));

    return res.status(201).json({
      success: true,
      paymentId: payment.id,
      proofUrl: url,
      message: 'Proof of payment received. Your registration will be confirmed once it has been checked.',
    });
  } catch (err) {
    next(err);
  }
});

// ─── POST /api/payments/paynow-result (Webhook / IPN) ────────────────────────

router.post('/paynow-result', express.urlencoded({ extended: false }), async (req, res, next) => {
  try {
    const params = req.body;

    // Verify hash to prevent spoofed callbacks
    if (!paynowService.verifyHash(params)) {
      console.warn('[Paynow IPN] Hash verification failed', params);
      return res.status(400).send('Invalid hash');
    }

    const rawStatus = (params.status || '').toLowerCase();
    const isPaid = rawStatus === 'paid';
    const paynowRef = params.reference;

    // Find the payment record by Paynow reference
    const [payRows] = await query(
      'SELECT * FROM payments WHERE paynow_reference = ? ORDER BY created_at DESC LIMIT 1',
      [paynowRef]
    );

    if (!payRows.length) {
      // Two very different situations share this branch. A callback for a
      // reference we never held (rows cleared during testing, say) is noise. A
      // *paid* callback with nothing to credit means money moved and no record
      // exists — that has to reach a person, not just the log.
      if (isPaid) {
        console.error('[Paynow IPN] CRITICAL: paid callback with no matching payment record', {
          reference: paynowRef,
          paynowreference: params.paynowreference,
          amount: params.amount,
          status: params.status,
        });
        emailService
          .sendUnmatchedPaymentAlert(params)
          .catch((err) => console.error('[Email Error]', err.message));
      } else {
        console.warn(`[Paynow IPN] No payment record for ref (status ${rawStatus}):`, paynowRef);
      }
      return res.status(200).send('OK'); // Acknowledge to prevent retries
    }

    const payment = payRows[0];

    if (isPaid && payment.status !== 'paid') {
      await query(
        `UPDATE payments SET status = 'paid', paynow_status_raw = ?, paid_at = NOW() WHERE id = ?`,
        [params.status, payment.id]
      );
      // Re-derive from the ledger rather than adding this payment onto the
      // running total. Paynow retries its callback, and the poll endpoint can
      // race it, so the same payment may be settled twice — summing the 'paid'
      // rows gives the same answer however many times it runs, where an
      // increment would credit the money twice. It also means a part payment
      // leaves the registration 'pending' with the remainder still owed.
      await syncRegistrantFinancials(payment.registrant_id);

      const [regRows] = await query('SELECT * FROM registrants WHERE id = ?', [payment.registrant_id]);
      if (regRows.length) {
        const [updPayRows] = await query('SELECT * FROM payments WHERE id = ?', [payment.id]);
        Promise.all([
          emailService.sendPaymentConfirmation(regRows[0], updPayRows[0]),
          emailService.sendAdminPaymentNotification(regRows[0], updPayRows[0]),
        ]).catch((err) => console.error('[Email Error]', err.message));
      }
    } else {
      await query(
        `UPDATE payments SET status = ?, paynow_status_raw = ? WHERE id = ?`,
        [rawStatus, params.status, payment.id]
      );
    }

    return res.status(200).send('OK');
  } catch (err) {
    next(err);
  }
});

module.exports = router;
