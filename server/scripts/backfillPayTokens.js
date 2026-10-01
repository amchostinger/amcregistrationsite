/**
 * scripts/backfillPayTokens.js
 * Mint a payment-link token for every registrant that predates the pay_token
 * column, so the 49 delegates already carrying a balance get working links in
 * their next reminder. Safe to re-run: rows that already hold a token are left
 * alone.
 *
 * Usage: node scripts/backfillPayTokens.js
 */

require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });

const { query } = require('../config/db');
const { ensurePayToken } = require('../services/payLinkService');

(async () => {
  const [rows] = await query(
    'SELECT id, registration_ref FROM registrants WHERE pay_token IS NULL ORDER BY id'
  );

  if (!rows.length) {
    console.log('Every registrant already has a payment token. Nothing to do.');
    process.exit(0);
  }

  console.log(`Minting tokens for ${rows.length} registrant(s)…`);
  let done = 0;
  for (const row of rows) {
    const token = await ensurePayToken(row.id);
    if (token) done += 1;
    else console.warn(`  ! ${row.registration_ref} (id ${row.id}) — no token minted`);
  }

  console.log(`Done: ${done}/${rows.length} tokens minted.`);
  process.exit(0);
})().catch((err) => {
  console.error('Backfill failed:', err.message);
  process.exit(1);
});
