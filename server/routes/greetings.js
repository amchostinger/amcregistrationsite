/**
 * routes/greetings.js
 * GET /api/greetings — published fraternal greetings, in display order.
 *
 * Goodwill messages and words of solidarity from Methodist leaders, partner
 * churches and other organisations. Managed under /api/admin/greetings.
 */

const express = require('express');
const router = express.Router();
const { query } = require('../config/db');

router.get('/', async (req, res, next) => {
  try {
    // received_on is formatted in SQL: a DATE parsed into a JS Date at the
    // session zone would serialise as the previous day in UTC.
    const [rows] = await query(
      `SELECT id, sender_name, sender_title, organization, country, category, message,
              photo_url, attachment_url, DATE_FORMAT(received_on, '%Y-%m-%d') AS received_on,
              display_order
       FROM fraternal_greetings
       WHERE published = 1
       ORDER BY display_order ASC, received_on DESC, id DESC`
    );
    res.json(rows);
  } catch (err) {
    next(err);
  }
});

module.exports = router;
