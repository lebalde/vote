-- Migration 016 : justificatif demandé par le bureau à un membre précis, en cas de doute.
-- Date et motif de la demande ; vides s'il n'y en a pas (ou plus : document reçu, demande annulée).
ALTER TABLE users ADD COLUMN proof_requested_at TEXT;
ALTER TABLE users ADD COLUMN proof_request_reason TEXT;
