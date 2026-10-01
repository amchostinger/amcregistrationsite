-- Self-service payment links.
--
-- A delegate who owes money gets a link in their reminder email that opens a
-- page showing their balance and lets them pay it through Paynow. Registration
-- references are sequential (AMC2027-00046, -00047, …), so the reference alone
-- cannot authorise that page — anyone could walk the series and read every
-- delegate's name, email and outstanding balance. The link therefore carries an
-- unguessable per-registrant token, and the page refuses to load without it.
--
-- Nullable rather than NOT NULL: a row with no token simply has no live payment
-- link yet, which the application mints on demand. Making it required would
-- turn any gap into a failed insert.

ALTER TABLE registrants
  ADD COLUMN pay_token CHAR(48) NULL AFTER registration_ref,
  ADD UNIQUE KEY uq_registrants_pay_token (pay_token);
