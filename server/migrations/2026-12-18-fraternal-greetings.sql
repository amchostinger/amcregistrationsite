-- Migration: 2026-12-18
-- Fraternal greetings — goodwill messages and words of solidarity received from
-- Methodist leaders, partner churches and other organisations, published on the
-- public site under /greetings.
--
-- Apply with:  mysql amc_conference_2027 < server/migrations/2026-12-18-fraternal-greetings.sql
-- Safe to re-run.

CREATE TABLE IF NOT EXISTS fraternal_greetings (
  id              INT NOT NULL AUTO_INCREMENT,
  sender_name     VARCHAR(200) NOT NULL,
  sender_title    VARCHAR(200) NOT NULL DEFAULT '',   -- e.g. "Presiding Bishop"
  organization    VARCHAR(300) NOT NULL DEFAULT '',   -- church / body they write for
  country         VARCHAR(120) NOT NULL DEFAULT '',
  category        ENUM('methodist_leader','partner_church','organization')
                    NOT NULL DEFAULT 'methodist_leader',
  message         MEDIUMTEXT NOT NULL,                -- restricted rich-text HTML
  photo_url       VARCHAR(500) NOT NULL DEFAULT '',   -- portrait or logo
  attachment_url  VARCHAR(500) NOT NULL DEFAULT '',   -- scanned original letter
  received_on     DATE NULL,
  published       TINYINT(1) NOT NULL DEFAULT 1,
  display_order   INT NOT NULL DEFAULT 0,
  created_at      TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at      TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_published (published, display_order)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
