/**
 * services/payLinkService.js
 * Self-service payment links for delegates who still owe money.
 *
 * A reminder email carries a link to /pay/<ref>?t=<token>. The token is what
 * authorises the page: registration references run in sequence, so anyone able
 * to read AMC2027-00046 can guess -00047, and a page keyed on the reference
 * alone would hand out every delegate's name, email and balance to whoever
 * counted upwards. The token is 24 random bytes, so it cannot be walked.
 *
 * Tokens are minted on demand and then reused, so a delegate who gets two
 * reminders sees the same link in both and an older email never goes dead.
 */

const crypto = require('crypto');
const { query } = require('../config/db');

const TOKEN_BYTES = 24; // → 48 hex characters, matching CHAR(48)

function generateToken() {
  return crypto.randomBytes(TOKEN_BYTES).toString('hex');
}

/**
 * The registrant's payment token, minting one if the row has none.
 *
 * Writes conditionally (`WHERE pay_token IS NULL`) so two reminders sent at the
 * same instant cannot overwrite each other's token and invalidate the link that
 * the losing send has already put in an email. Whoever loses that race re-reads
 * the row and returns the winner's token.
 *
 * @param {number} registrantId
 * @returns {Promise<string|null>} The token, or null if the registrant is gone.
 */
async function ensurePayToken(registrantId) {
  const [rows] = await query('SELECT pay_token FROM registrants WHERE id = ?', [registrantId]);
  if (!rows.length) return null;
  if (rows[0].pay_token) return rows[0].pay_token;

  const token = generateToken();
  const [result] = await query(
    'UPDATE registrants SET pay_token = ? WHERE id = ? AND pay_token IS NULL',
    [token, registrantId]
  );

  if (result.affectedRows === 1) return token;

  const [fresh] = await query('SELECT pay_token FROM registrants WHERE id = ?', [registrantId]);
  return fresh[0]?.pay_token || null;
}

/**
 * Look a registrant up from a payment link, rejecting a bad or absent token.
 *
 * Both halves are matched in one indexed query and the token is compared in
 * constant time, so a caller learns nothing from how long the lookup took or
 * from which half they got wrong — a wrong token and a wrong reference give the
 * same answer.
 *
 * @param {string} ref   — registration_ref from the URL
 * @param {string} token — t= query parameter
 * @returns {Promise<object|null>} The registrant row, or null.
 */
async function findByPayLink(ref, token) {
  const reference = String(ref || '').trim();
  const supplied = String(token || '').trim();
  if (!reference || !supplied) return null;

  const [rows] = await query(
    'SELECT * FROM registrants WHERE registration_ref = ? AND pay_token IS NOT NULL',
    [reference]
  );
  if (!rows.length) return null;

  const expected = rows[0].pay_token;
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(supplied, 'utf8');
  if (a.length !== b.length) return null;
  if (!crypto.timingSafeEqual(a, b)) return null;

  return rows[0];
}

/**
 * The absolute URL a delegate follows to settle their balance.
 *
 * @param {object} registrant — must carry registration_ref and pay_token
 * @returns {string}
 */
function payLinkFor(registrant) {
  const base = String(process.env.CLIENT_URL || 'https://amcconference2027.org').replace(/\/$/, '');
  const ref = encodeURIComponent(registrant.registration_ref);
  const token = encodeURIComponent(registrant.pay_token || '');
  return `${base}/pay/${ref}?t=${token}`;
}

module.exports = { ensurePayToken, findByPayLink, payLinkFor, generateToken };
