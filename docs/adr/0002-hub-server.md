# ADR 0002: Self-hosted Hub for team features

- Status: accepted, amended by ADR 0039 (optional hosted services)
- Date: 2026-10-21

## Context

Teams need shared vaults with roles, access revocation, SSO, SCIM, shared
session logs, audit logs, and live terminal sharing. These features need a
central authority. Tauminus is local-first and asks for no account.

Personal sync works without a server. An encrypted blob in a git repo, an S3
bucket, or a synced folder is enough for one person on several devices.

Team features do not work that way:

- Revocation needs an authority that stops serving new keys to a removed member
  and rotates vault keys.
- SSO and SCIM need a server that the identity provider calls.
- Live sharing needs a relay both peers can reach.
- An audit log needs a writer that members cannot edit.

## Decision

Build Tauminus Hub: a self-hosted server, GPL-3.0-or-later, written in Rust,
shipped as one binary plus Postgres and as a Docker image. The Tauminus
project does not run a hosted Hub in the first releases.

The local Hub operator uses the synchronous Rust PostgreSQL client to bind
parameters, observe row locks and commit each membership change atomically.
It replaces a shell dependency on the external PostgreSQL client and a
separate connection or transaction implementation. The Hub pins
`postgres` to 0.19.15. The crate is dual-licensed under MIT or Apache-2.0,
both allowed by `deny.toml`. The rust-postgres maintainers published this
version on 3 December 2026. The upstream repository was active on 5 December
2026. [Crate release](https://crates.io/crates/postgres/0.19.15) ?
[Upstream repository](https://github.com/rust-postgres/rust-postgres)

### Authenticated viewer invitations

On upgrade, drain older Hub membership writers and wait for their pending
transactions to finish. Deploy the new writer, run `tauminus-hub init-db` to
verify and index every existing vault, then start
`tauminus-hub serve-viewers TLS_ADDR`. If a rollback accepts membership writes,
repeat the drain and final `init-db` before enabling viewer service again.
The listener requires TLS 1.3 and a client certificate signed by the device CA.
The configured OAuth server introspects the access token over TLS on every
request. A token must be active, unexpired, issued by the configured issuer,
addressed to this Hub and scoped to `tauminus.viewer`. The subject must own
the current device in the signed vault membership history. If introspection
returns an RFC 8705 certificate thumbprint, it must match the peer's TLS leaf.
The Hub refuses unrecognized confirmation methods. The device signs
the Hub audience, vault and SHA-256 of its TLS leaf with its existing signing
key. The Hub checks this binding against the leaf from the TLS handshake.

A device with use permission invites one other enrolled member's device to
one live instance and session for at most 24 hours. The Hub checks the
current memberships under the vault lock for issuance, redemption and host
acknowledgement. A redeemed invitation identifies the peer certificate to the
issuing device. The host checks its live target and returns the handle from
its read-only lease. Before it admits the peer, the host verifies the leaf
signature against the selected member's device card in its own pinned
membership log. It caps the lease at the deadline the owner selected.
The viewer authenticates again every two seconds. The Hub expires viewer
liveness after twelve seconds without a successful authenticated redemption.
Withdrawing a share drains that lease. The host checks
membership while viewing, and closes the lease on a denial, contact failure
or expiry. The receiver on the original host enforces the lease deadline
even for an idle viewer. Each authenticated connection receives new output only.
The host's earlier output stays private. The Hub never receives terminal bytes.

The listener reads `TAUMINUS_VIEWER_SERVER_CERT`, `TAUMINUS_VIEWER_SERVER_KEY`
and `TAUMINUS_VIEWER_DEVICE_CA` as PEM paths. Configure `TAUMINUS_VIEWER_ISSUER`,
`TAUMINUS_VIEWER_AUDIENCE`, `TAUMINUS_VIEWER_INTROSPECTION_URL`,
`TAUMINUS_VIEWER_CLIENT_ID` and `TAUMINUS_VIEWER_CLIENT_SECRET` for OAuth
introspection. An optional `TAUMINUS_VIEWER_ISSUER_CA` replaces system trust
for a private issuer. Redirects and environment proxies are disabled.

Signed-in team-log clients use the same mutual-TLS listener. For each read or
export, POST JSON containing the hexadecimal vault ID, device ID, log-specific
certificate binding and version hash (`vault`, `device`, `binding`,
`version`). Use `/v1/team-logs/view` with OAuth scope `tauminus.logs.view`
or `/v1/team-logs/export` with `tauminus.logs.export`.
`DeviceKeys::bind_log_certificate` signs the leaf hash for this Hub and vault.
A viewer invitation proof authorizes only the invitation endpoint.
After the vault lock is acquired, the log receiver checks current team
membership, the device's action-specific log grant and token expiry.
Four log workers run independently of invitation heartbeats. An indexed lookup
rejects unavailable versions and missing grants before signature-history replay.
The view permission releases the recording for local viewing. Granting it lets
the recipient retain those bytes. Export permission governs the export endpoint.
A successful response contains the signed, encrypted envelope as
`application/octet-stream`. A denial has an empty body.

The Hub indexes the public device cards from each verified membership
commit. `init-db` builds the index for existing vaults. Retrying a signed
append repairs an index left behind by an older writer. Removing a member
also releases the vault's invitation slots for that member. When a signed
checkpoint changes during an active poll, the client can authenticate again
within the original request deadline.

The issuer sends one request ID per intentional invitation. Its first eight
bytes are the signed big-endian Unix time two minutes after the first
attempt. The last sixteen bytes are random. The Hub accepts the 48 hex
digits while the timestamp is in the future and at most three minutes
ahead of its database clock. After a lost reply, the same authenticated
device can recover the same ticket and original expiry for the same viewer,
session and lifetime. Withdrawal, expiry and membership revocation also
invalidate recovery. Each vault retains at most 256 retry receipts and
128 active invitations. The desktop keeps the request ID and the owner's
original deadline in memory while the response is uncertain. If the desktop
exits or stays offline past the retry window, an unconfirmed invitation
can occupy a slot until its original expiry. It admits a viewer only after
the issuing desktop approves the peer and installs the read-only lease.

The service reuses the locked rustls/ring transport and reqwest client
already used by the desktop. These replace custom TLS and HTTP handling.
The TLS stack is MIT or Apache-2.0 and maintained by the rustls project.
Reqwest is MIT or Apache-2.0 and maintained upstream with the version
already pinned in the workspace.

## Constraints

- The desktop app works fully without a Hub. Hub features are additive.
- Vault contents stay end-to-end encrypted. The Hub stores ciphertext and
  wrapped keys and cannot read secrets.
- Live sharing goes through the Hub relay end-to-end encrypted between peers.
- The client speaks OIDC. SAML terminates on the Hub.

## Consequences

- Teams need to operate a service. Small teams can use git or S3 sync with
  shared keys and skip the Hub, without revocation.
- The Hub is a second product with its own threat model, tests, and security
  review before v1.0 ships.
- A hosted Hub can come later without changing the protocol.
