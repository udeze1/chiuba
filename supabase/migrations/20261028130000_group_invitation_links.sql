-- group_invitation_links: leader-issued invitation links.
--
-- A leader creates a link; the link carries only a random token. The token is
-- stored here ONLY as a SHA-256 hash, so a database read cannot recover a usable
-- link. No phone number, name or other personal data is in the link or in this
-- table. Redeeming a link (signed-in user) creates an 'invited' group_members row
-- bound to that account; the person must still accept it explicitly.
--
-- Additive: one new table, nothing existing is altered. Rolling back = DROP TABLE.
-- RLS is enabled with no policies: only the backend (service role) can read or
-- write it, like the platform's other internal tables.
--
-- Defaults chosen so a forwarded link is low-risk: single use, expires. Both are
-- set per link by the backend from config (INVITATION_LINK in groupSavingsConfig).

CREATE TABLE IF NOT EXISTS group_invitation_links (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id    uuid NOT NULL REFERENCES groups(id),
  issued_by   uuid NOT NULL REFERENCES auth.users(id),
  token_hash  text NOT NULL UNIQUE,
  expires_at  timestamptz NOT NULL,
  max_uses    integer NOT NULL DEFAULT 1 CHECK (max_uses >= 1 AND max_uses <= 50),
  use_count   integer NOT NULL DEFAULT 0 CHECK (use_count >= 0),
  revoked_at  timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now(),
  CHECK (use_count <= max_uses)
);

CREATE INDEX IF NOT EXISTS idx_group_invitation_links_group ON group_invitation_links(group_id);

ALTER TABLE group_invitation_links ENABLE ROW LEVEL SECURITY;
