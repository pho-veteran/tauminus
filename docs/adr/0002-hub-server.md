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

The operator starts `tauminus-hub serve-viewers TLS_ADDR` after `init-db`. The
listener requires TLS 1.3 and a client certificate signed by the device CA.
The configured OAuth server introspects the access token over TLS on every
request. A token must be active, unexpired, issued by the configured issuer,
addressed to this Hub and scoped to `tauminus.viewer`. The subject must own
the current device in the signed vault membership history. The device signs
the Hub audience, vault and SHA-256 of its TLS leaf with its existing signing
key. The Hub checks this binding against the leaf from the TLS handshake.

A device with use permission invites one other enrolled member`s device to
one live instance and session for at most 24 hours. The Hub checks the
current memberships under the vault lock for issuance, redemption and host
acknowledgement. A redeemed invitation identifies the peer certificate to the
issuing device. The host checks its live target and returns the handle from
its read-only lease. Withdrawing a share drains that lease. The host checks
membership while viewing, and closes the lease on a denial, contact failure
or expiry. The receiver on the original host enforces the lease deadline
even for an idle viewer. The Hub never receives terminal bytes.

The listener reads `TAUMINUS_VIEWER_SERVER_CERT`, `TAUMINUS_VIEWER_SERVER_KEY`
and `TAUMINUS_VIEWER_DEVICE_CA` as PEM paths. Configure `TAUMINUS_VIEWER_ISSUER`,
`TAUMINUS_VIEWER_AUDIENCE`, `TAUMINUS_VIEWER_INTROSPECTION_URL`,
`TAUMINUS_VIEWER_CLIENT_ID` and `TAUMINUS_VIEWER_CLIENT_SECRET` for OAuth
introspection. An optional `TAUMINUS_VIEWER_ISSUER_CA` replaces system trust
for a private issuer. Redirects and environment proxies are disabled.

An enrolled desktop reads its administrator-provisioned `team-viewer/profile.json`
under the app configuration directory. Its fields are `hub` (the HTTPS
`/v1/viewer-invitations` endpoint), `vault`, `device`, `binding`,
`deviceAuthorizationEndpoint`, `tokenEndpoint`, `clientId` and `peers`.
`peers` maps an issuing device ID to its preconfigured HTTPS watch address.
The vault and device IDs are hexadecimal. `binding` is the hex signature from
`DeviceKeys::bind_viewer_certificate`. Keep `device-cert.pem`, `device-key.pem`,
`hub-ca.pem` and `issuer-ca.pem` beside the profile and restrict the key to
the device account. The OAuth device flow keeps tokens and device codes in
native memory. The webview receives the verification URL and user code.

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
