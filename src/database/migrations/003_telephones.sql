-- Migration 003 : coordonnées des membres
--   phone  = numéro principal (obligatoire à l'inscription)
--   phone2 = numéro secondaire (facultatif)
--   wechat = identifiant WeChat (facultatif)
-- Format des numéros : indicatif + numéro, ex. « +224 621000000 » (Guinée) ou « +86 13800138000 » (Chine).
ALTER TABLE users ADD COLUMN phone2 TEXT;
ALTER TABLE users ADD COLUMN wechat TEXT;
