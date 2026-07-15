-- Download Statement: async PDF/CSV generation requests
--
-- No file-generation/background-job infrastructure existed before this —
-- statements are generated out-of-band (a scheduler job, see statement
-- generation/cleanup jobs in backend/src/lib/scheduler.ts) rather than inline
-- in the request/response cycle, since generating + encrypting + uploading a
-- file for a large account shouldn't hold an HTTP connection open. One row
-- per request tracks its lifecycle end to end for polling, auditing, and
-- duplicate-request prevention (CLAUDE.md §"Prevent duplicate simultaneous
-- generation requests").
--
-- Files are encrypted before upload (file_iv holds the AES-GCM IV) and
-- automatically expire — file_path is nulled and the storage object deleted
-- by the cleanup job once expires_at passes, never a live download after that.

CREATE TABLE IF NOT EXISTS statement_requests (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id           UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  account_id        UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  start_date        DATE NOT NULL,
  end_date          DATE NOT NULL,
  category          TEXT NOT NULL DEFAULT 'all',
  format            TEXT NOT NULL CHECK (format IN ('pdf', 'csv')),
  include_balance   BOOLEAN NOT NULL DEFAULT false,
  include_address   BOOLEAN NOT NULL DEFAULT false,
  password_protect  BOOLEAN NOT NULL DEFAULT false, -- future-ready toggle, not yet implemented
  status            TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'processing', 'completed', 'failed')),
  file_path         TEXT,
  file_iv           TEXT,
  error_message     TEXT,
  expires_at        TIMESTAMPTZ,
  requested_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at      TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_statement_requests_user_status
  ON statement_requests (user_id, status);

CREATE INDEX IF NOT EXISTS idx_statement_requests_worker_queue
  ON statement_requests (status, requested_at)
  WHERE status = 'pending';

ALTER TABLE statement_requests ENABLE ROW LEVEL SECURITY;
