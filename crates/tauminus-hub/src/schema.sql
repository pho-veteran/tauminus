-- SPDX-FileCopyrightText: 2026 Tauminus contributors
-- SPDX-License-Identifier: GPL-3.0-or-later

BEGIN;
CREATE SCHEMA IF NOT EXISTS tauminus_hub;
CREATE TABLE IF NOT EXISTS tauminus_hub.vaults (
    id bytea PRIMARY KEY CHECK (octet_length(id) = 16),
    first_hash bytea NOT NULL CHECK (octet_length(first_hash) = 32),
    sequence bigint NOT NULL CONSTRAINT vaults_sequence_nonnegative CHECK (sequence >= 0),
    head_hash bytea NOT NULL CHECK (octet_length(head_hash) = 32),
    initial_history bytea NOT NULL CHECK (octet_length(initial_history) BETWEEN 1 AND 67125248)
);
-- Existing rows keep their originally verified first batch in vaults.initial_history.
-- The original sequence bound applied to one upload rather than a vault's lifetime.
DO $migration$
BEGIN
    IF EXISTS (SELECT 1 FROM information_schema.columns
               WHERE table_schema='tauminus_hub' AND table_name='vaults' AND column_name='history') THEN
        ALTER TABLE tauminus_hub.vaults RENAME COLUMN history TO initial_history;
    END IF;
    IF EXISTS (SELECT 1 FROM pg_constraint
               WHERE conrelid='tauminus_hub.vaults'::regclass AND conname='vaults_sequence_check') THEN
        ALTER TABLE tauminus_hub.vaults DROP CONSTRAINT vaults_sequence_check,
            ADD CONSTRAINT vaults_sequence_nonnegative CHECK (sequence >= 0);
    END IF;
END
$migration$;
CREATE TABLE IF NOT EXISTS tauminus_hub.membership_batches (
    vault bytea NOT NULL REFERENCES tauminus_hub.vaults(id),
    first_sequence bigint NOT NULL CHECK (first_sequence > 0),
    history bytea NOT NULL CHECK (octet_length(history) BETWEEN 1 AND 67125248),
    PRIMARY KEY (vault, first_sequence)
);
CREATE TABLE IF NOT EXISTS tauminus_hub.item_versions (
    vault bytea NOT NULL REFERENCES tauminus_hub.vaults(id),
    item_id bytea NOT NULL CHECK (octet_length(item_id) = 16),
    digest bytea NOT NULL CHECK (octet_length(digest) = 32),
    envelope bytea NOT NULL CHECK (octet_length(envelope) BETWEEN 1 AND 4194304),
    PRIMARY KEY (vault, digest)
);
-- Session logs are distinct from shared vault items. Neither personal recordings
-- nor the generic item-use path can address these versions.
CREATE TABLE IF NOT EXISTS tauminus_hub.team_log_versions (
    vault bytea NOT NULL REFERENCES tauminus_hub.vaults(id),
    digest bytea NOT NULL CHECK (octet_length(digest) = 32),
    envelope bytea NOT NULL CHECK (octet_length(envelope) BETWEEN 1 AND 4194304),
    PRIMARY KEY (vault, digest)
);
-- A missing grant denies both actions. Export includes permission to view.
CREATE TABLE IF NOT EXISTS tauminus_hub.team_log_access (
    vault bytea NOT NULL REFERENCES tauminus_hub.vaults(id),
    device bytea NOT NULL CHECK (octet_length(device) = 16),
    may_export boolean NOT NULL,
    PRIMARY KEY (vault, device)
);
-- Look up the authenticated principal before reading a signed history. Only
-- the signed history at the locked checkpoint can authorize an operation.
ALTER TABLE tauminus_hub.vaults ADD COLUMN IF NOT EXISTS viewer_membership_head bytea
    CHECK (octet_length(viewer_membership_head) = 32);
CREATE INDEX IF NOT EXISTS viewer_membership_backfill
    ON tauminus_hub.vaults (id) WHERE viewer_membership_head IS DISTINCT FROM head_hash;
CREATE TABLE IF NOT EXISTS tauminus_hub.viewer_members (
    vault bytea NOT NULL REFERENCES tauminus_hub.vaults(id),
    device bytea NOT NULL CHECK (octet_length(device) = 16),
    subject text NOT NULL CHECK (octet_length(subject) BETWEEN 1 AND 256),
    sign_key bytea NOT NULL CHECK (octet_length(sign_key)=32),
    seal_key bytea NOT NULL CHECK (octet_length(seal_key)=32),
    host_since bigint CHECK (host_since >= 0),
    PRIMARY KEY (vault, device)
);
-- One viewer invitation binds two enrolled devices to an original host instance.
-- The URL locator, opaque instance and lease handles do not authorize a request.
CREATE TABLE IF NOT EXISTS tauminus_hub.viewer_invitations (
    id bytea PRIMARY KEY CHECK (octet_length(id) = 32),
    vault bytea NOT NULL REFERENCES tauminus_hub.vaults(id),
    owner_device bytea NOT NULL CHECK (octet_length(owner_device) = 16),
    owner_cert bytea NOT NULL CHECK (octet_length(owner_cert) = 32),
    viewer_device bytea NOT NULL CHECK (octet_length(viewer_device) = 16),
    instance bytea NOT NULL CHECK (octet_length(instance) = 16),
    session_id bytea NOT NULL CHECK (octet_length(session_id) = 8),
    issued_sequence bigint NOT NULL CHECK (issued_sequence >= 0),
    expires_at bigint NOT NULL,
    viewer_cert bytea CHECK (octet_length(viewer_cert) BETWEEN 1 AND 16384),
    viewer_until bigint,
    viewer_binding bytea CHECK (octet_length(viewer_binding) = 64),
    viewer_seen_until bigint,
    lease_id bytea CHECK (octet_length(lease_id) = 16),
    lease_until bigint
);
CREATE INDEX IF NOT EXISTS viewer_invitation_vault_expiry
    ON tauminus_hub.viewer_invitations (vault, expires_at);
-- A committed issue can be retried until its caller's original deadline. A
-- withdrawn or revoked grant leaves a receipt with no invitation to recover.
CREATE TABLE IF NOT EXISTS tauminus_hub.viewer_issue_receipts (
    request_hash bytea PRIMARY KEY CHECK (octet_length(request_hash) = 32),
    vault bytea NOT NULL REFERENCES tauminus_hub.vaults(id),
    invitation bytea UNIQUE REFERENCES tauminus_hub.viewer_invitations(id) ON DELETE SET NULL,
    lifetime bigint NOT NULL CHECK (lifetime BETWEEN 1 AND 86400),
    retry_until bigint NOT NULL
);
CREATE INDEX IF NOT EXISTS viewer_issue_receipt_vault_expiry
    ON tauminus_hub.viewer_issue_receipts (vault, retry_until);
COMMIT;
