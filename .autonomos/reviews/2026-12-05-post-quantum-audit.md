# Post-quantum cryptography audit

<!-- cspell:words CSPRNG MLKEM NCSC Oratomic preimage qubits Shor Toffoli -->

December 5, 2026 · Postdot main at `c5fa05e9` · Released image `0.1.0-alpha.16`

## Verdict

- Public disclosures justify accelerating migration. They do not establish a practical RSA or ECC
  break in Postdot's deployment.
- Prioritize recorded network traffic carrying private drafts, media, or credentials.
- The released Bun 1.4.4 image already negotiated hybrid TLS in a default HTTPS fetch.
- Keep AES-256-GCM and SHA-256/HMAC-SHA-256. Improve backup protection and key rotation.
- Track post-quantum authentication through browser, identity, and provider standards.

## What changed in 2026

- **March 25 and 30.** Google set an internal 2029 migration target. Google Quantum AI estimated
  that one circuit for the secp256k1 discrete logarithm would need at most 1,200 logical qubits
  and 90 million Toffoli gates. Oratomic and collaborators estimated P-256 and RSA-2048 costs
  on hypothetical fault-tolerant neutral-atom machines, including a few days for P-256 with
  26,000 physical qubits under their assumptions. Logical and physical counts measure different
  resources. Neither paper reports a real-world RSA or ECC key recovery.
  [Google timeline][google], [Google Quantum AI paper][google-paper], [Oratomic paper][oratomic].
- **November 30 and December 1.** Anthropic published theoretical lattice cryptanalysis. The
  UK NCSC assessed that the public findings posed no threat to deployed ML-KEM or ML-DSA.
  [Anthropic papers][anthropic], [NCSC assessment][ncsc].
- **December 2 and 3.** US agencies confirmed private disclosures affecting some cryptography
  in use. NSA urged immediate migration for US National Security Systems, and eight companies,
  including OpenAI and Anthropic, publicly backed accelerated adoption of NIST standards.
  Cloudflare moved its own target from 2029 to 2027, citing AI-accelerated research. The public
  government and industry statements leave algorithms, parameters, and attack cost unspecified.
  Claims of a practical classical RSA-2048 or ECC break remain unverified. The target dates are
  migration commitments. [US statement][us], [NSA release][nsa], [industry statement][joint],
  [Cloudflare April roadmap][cf-april], [Cloudflare December roadmap][cf-dec].

NIST finalized [ML-KEM (FIPS 203)][f203] for key establishment and [ML-DSA (FIPS 204)][f204]
and [SLH-DSA (FIPS 205)][f205] for signatures on August 13, 2024. The first two use module
lattices. SLH-DSA is stateless and hash-based. [NIST IR 8547][nist-roadmap] became final in
October 2026 and describes transition away from quantum-vulnerable public-key standards.
[IETF RFC 10024][rfc] standardized the X25519 plus ML-KEM-768 hybrid for TLS 1.3 in August 2026.

A sufficiently capable fault-tolerant quantum computer running Shor's algorithm could recover
RSA and ECC private keys, including ephemeral ECDH secrets from recorded handshakes. An observer
can capture classical TLS today and decrypt it later. Forward secrecy protects against later
theft of a certificate key, while recorded ephemeral exchanges remain vulnerable to quantum
discrete logarithms. A hybrid exchange protects confidentiality on the negotiated hop if either
component remains secure and TLS authentication works at the time. Certificate and application
signatures have a separate forgery risk. Public posts and expired tokens have less residual
value than embargoed content, inbox data, reusable passwords, and long-lived refresh tokens.
[RFC 10024][rfc], [NSA migration advisory][nsa].

Grover gives a quadratic speedup for ideal unstructured key or preimage search. It roughly
halves the exponent in that model, leaving about 128 bits of ideal key-search work for AES-256,
before practical circuit costs. Hash collision bounds and authentication-tag security have
different models. Passwords and bearer tokens are limited by secret entropy and lifetime.
[NIST transition guidance][nist-roadmap].

## Hybrid TLS availability

| Stack | X25519MLKEM768 status as of December 5, 2026 |
| --- | --- |
| Cloudflare | Edge with compatible clients. Origin TLS and Tunnel have separate handshakes. |
| Google | Chrome 131+ defaults to the standardized hybrid on supported platforms. |
| Apple | Safari 26+ and supported OS 26 networking APIs offer the hybrid by default. |
| OpenSSL | 3.5.0 (April 2025) includes and prefers hybrid groups by default. |
| BoringSSL | Implements the hybrid used by Chrome. Runtime settings determine negotiation. |
| Bun | BoringSSL-backed. Confirmed for default fetch in 1.4.4 and 1.4.5 below. |
| Node.js | Official 24.5.0+ and 22.20.0+ builds bundle OpenSSL 3.5 in those lines. |

Node inherits the bundled OpenSSL preference with default group settings. Check third-party
builds and explicit group lists. Cloudflare's browser-edge TLS, edge-origin TLS, and the last
hop to Postdot need independent assessment. TLS 1.3 can still negotiate a classical group.
Support for hybrid key exchange does not imply post-quantum WebPKI certificates.
[Cloudflare compatibility][cf-support], [Cloudflare origin][cf-origin], [Apple TLS][apple],
[OpenSSL 3.5][openssl], [Bun TLS][bun], [Node 24.5][node24], [Node 22.20][node22].

### Reproduced on Linux x86-64

Run a fresh process in the released image pinned by digest. Cloudflare reports the group it
actually negotiated in its trace response.

```sh
digest=fc7dc7fad87a00357debc79ea4a71ee5bb2d1dca25e62b7ea76d4aac34185432
docker run --rm --entrypoint bun "ghcr.io/postdot/postdot@sha256:$digest" -e '
const response = await fetch("https://www.cloudflare.com/cdn-cgi/trace");
console.log(Bun.version, response.status, (await response.text())
  .split("\n").filter(line => /^(http|tls|kex)=/.test(line)).join(" "));
'
```

Result: `1.4.4 200 http=http/1.1 tls=TLSv1.3 kex=X25519MLKEM768`. The pinned Bun base
image and host Bun 1.4.5 produced the same HTTP and TLS fields. This verifies default fetch
to one compatible peer. Negotiation with individual providers, HTTP/3, ARM64, S3, SMTP,
PostgreSQL and customer proxies was outside the probe.

## Repository inventory

Reviewed tracked crypto call sites, runtime configuration and the lockfile's Better Auth
1.7.29, its plugins, and SimpleWebAuthn 13.3.3 defaults. Source paths below refer to the audit
commit. Risks assume access to captured traffic, data, or public keys as appropriate.

| Surface | Algorithm or owner | Quantum exposure and Postdot action |
| --- | --- | --- |
| Inbound TLS | Reverse proxy or edge | Shor on classical exchange. Prefer and verify hybrid. |
| Outbound HTTPS | Bun and remote peers | Same per hop. Test release image and peer support. |
| S3 | Bun S3Client, SigV4 HMAC-SHA-256 | TLS peer matters. Keep request MAC. |
| PostgreSQL and SMTP | Deployment TLS and peer auth | Check remote links independently. |
| Stored secrets | AES-256-GCM, envelope v1 | Generic key search. Keep AES, add rotation. |
| Passwords | Salted scrypt | Offline guessing bound by password choice. Keep. |
| Sessions and links | Opaque tokens, HMAC-SHA-256, HS256 | Keep. Protect cookies on each hop. |
| 2FA | HMAC-SHA-1 TOTP, XChaCha20-Poly1305 | Keep standard TOTP and encrypted secrets. |
| Signed webhooks and URLs | HMAC-SHA-256 | No Shor exposure. Keep keys private. |
| API and invite keys | SHA-256 of random tokens | Preimage search. Retain expiry and revocation. |
| Passkeys | EdDSA, ES256, RS256 offered | Shor enables future forgery. Track WebAuthn. |
| OIDC | IdP JWS via discovery and JWKS | RSA/ECC issuers exposed to forgery. Track IdPs. |
| OIDC account tokens | Better Auth account rows | Limit retention and encrypt retained secrets. |
| Publisher OAuth | S256 PKCE where supported | Symmetric hash. Protect bearer tokens with TLS. |
| Bluesky proof | ES256, ES384, or ES512 DPoP | Shor enables forgery. Track AT Protocol. |
| Backup and transfer | SHA-256, plaintext bundle | Encrypt exports. Keep backup keys separate. |
| IDs, state, keys and nonces | Runtime CSPRNG | Retain secure randomness. Use dedicated secrets. |
| Other fingerprints | SHA-256 | Keep for integrity checks and deduplication. |
| Docs GitHub App | RS256 JWT | Shor could enable signing as the app. Track GitHub. |

- **Network.** `apps/api/src/index.ts` listens for HTTP. The self-hosting guide shows Caddy,
  Nginx and Traefik in front. Egress includes publishing APIs, webhooks, OIDC discovery and
  tokens, assistant providers and media fetches. `apps/api/src/modules/media/runtime.ts`
  constructs Bun's S3 client. `packages/db/src/client.ts` passes the deployment URL to Bun SQL.
  Nodemailer applies configured SMTP options, including implicit TLS where requested. The
  proxy, remote transport and storage choices are operator-dependent.
- **At rest.** `packages/db/src/encrypted-secret-crypto.ts` imports the decoded 32-byte
  `POSTDOT_PUBLISHER_ENCRYPTION_KEY` directly, without a KDF. It uses random 96-bit nonces,
  a 128-bit tag, and authenticated data binding domain, version, record ID and purpose.
  The envelope already has a version and key ID. The runtime has one configured key and
  rejects other IDs. Swapping the key cannot re-encrypt old records. Consumers cover publisher
  access and refresh tokens, OAuth verifier/state and serialized sessions, provider app
  credentials, webhook and notification secrets, and stored SMTP, OIDC, assistant,
  transcription and assistant people credentials. See `apps/api/src/index.ts` and the cipher
  factories in `packages/db/src`. SQLite files, PostgreSQL content and media are not
  whole-store encrypted by this cipher.
- **Human access.** `packages/auth/src/index.ts` and `plugins.ts` use Better Auth's scrypt
  with a random 16-byte salt, N=16384, r=16, p=1 and 64-byte output, including offline
  password recovery. Sessions use random 32-character tokens backed by database rows and
  signed cookies. Email verification uses HS256. Postdot does not enable the JWT issuer
  plugin. Better Auth uses a SHA-256-derived key from `BETTER_AUTH_SECRET` with
  XChaCha20-Poly1305 for TOTP seeds and encrypted backup codes. TOTP uses six digits at
  30-second intervals and HMAC-SHA-1. Known SHA-1 collision attacks do not imply recovery
  of HMAC keys. Trusted-device tokens use HMAC-SHA-256.
- **Identity signatures.** Passkey registration uses SimpleWebAuthn's defaults
  `[-8, -7, -257]`, respectively EdDSA, ES256 and RS256, with no attestation requested.
  The authenticator chooses a credential algorithm. Re-enrollment will be needed to change
  an existing credential's algorithm. OIDC uses Better Auth Generic OAuth and PKCE. The
  configured provider supplies signing algorithms and JWKS. With usable discovery metadata
  the dependency verifies the ID token with the discovered issuer, client audience and
  nonce binding. Postdot does not set `requireIdTokenVerification`; the dependency has a
  token-endpoint/UserInfo path when JWKS metadata is absent. RS256 in
  `packages/auth/src/testing.ts` is a fixture. The live Better Auth config omits the schema
  generator's `encryptOAuthTokens` option, so the dependency can store access and refresh
  tokens in plaintext on the account row. The ID token is stored separately without encryption.
  `apps/docs/worker/github.ts` uses RSA PKCS#1 v1.5 with SHA-256 for the docs GitHub App.
- **MACs, tokens and provider OAuth.** Project webhooks and custom HTTP signing cover timestamp
  and raw body. Media URLs and the assistant relay also use HMAC-SHA-256. Webhook secrets have
  32 random bytes. The Better Auth API-key plugin uses SHA-256 and generates a 64-letter
  random body by default. Workspace invitation tokens use 32 random bytes and SHA-256.
  Bootstrap tokens use 24 random bytes and SHA-256. `packages/oauth/src/authorization-code.ts`
  uses random OAuth state and SHA-256 PKCE or state digests where applicable. Bluesky's OAuth
  runtime generates an EC signing key based on the issuer's advertised DPoP options and
  serializes its private JWK inside encrypted provider state or session data.
- **Backups and checksums.** `packages/db/src/backup.ts` packages SQLite and optional media
  with SHA-256 checksums and restricted file permissions. PostgreSQL uses operator-run
  `pg_dump`. Transfer exports also use SHA-256. Neither path encrypts the full output.
  Checksums detect corruption without supplying keyed authenticity. SHA-256 also covers
  media integrity, migration checksums, and content fingerprints. Random bytes, Web Crypto
  `getRandomValues` and UUIDs come from the runtime or crypto dependencies.

## Ranked actions

1. **High. Document hybrid ingress.** Test a supported reverse proxy with a hybrid client and
   classical fallback. Document which hop terminates TLS and how to verify the group. Start
   with instances carrying long-lived private content. [Issue #166][issue-ingress].
2. **High. Check dependency freshness and TLS before each release.** Review the latest
   compatible Bun, base image and locked dependencies, record exceptions, and verify default
   egress against a compatible peer. Existing alpha.16 already passes the hybrid capability
   check, so this is a maintenance step. [Issue #167][issue-release].
3. **Medium. Document encrypted backups.** Cover SQLite, PostgreSQL, media and separate
   transcript storage where used. Verify a restore with separately retained keys.
   [Issue #169][issue-backup].
4. **Medium. Make stored-key rotation recoverable.** Use the existing envelope version and key
   ID. Add an explicit old-key read and re-encryption path with interruption and restore
   coverage. Rotate after compromise or when retiring old keys. [Issue #168][issue-rotation].
5. **Medium. Reduce OIDC token retention.** Confirm which records are needed for sign-in and
   logout. Remove unnecessary tokens and protect credentials that must be retained.
   [Issue #170][issue-oidc].

Watch for details of the private disclosures, changes to NIST guidance, PQ WebPKI and ACME
availability, provider and proxy rollout, and interoperable WebAuthn, JOSE and DPoP signatures.
Reassess if a practical break or a supported migration path is published. Preserve passkeys
and mainstream OIDC/provider interop today. Replacing symmetric primitives or introducing
application-level PQ cryptography has no immediate benefit for the verified exposure.

[google]:
  https://blog.google/innovation-and-ai/technology/safety-security/cryptography-migration-timeline/
[google-paper]: https://quantumai.google/static/site-assets/downloads/cryptocurrency-whitepaper.pdf
[oratomic]: https://arxiv.org/abs/2603.28627
[anthropic]: https://github.com/anthropics/formal-math/tree/main/lattices
[ncsc]:
  https://www.ncsc.gov.uk/news/ncsc-statement-on-recent-post-quantum-cryptography-research
[us]: https://www.whitehouse.gov/wp-content/uploads/2026/12/Encryption-Statement.pdf
[nsa]: https://www.nsa.gov/Press-Room/Press-Releases-Statements/Press-Release-View/Article/4662430/
[joint]: https://openai.com/index/joint-statement-post-quantum-cryptography/
[cf-april]: https://blog.cloudflare.com/post-quantum-roadmap/
[cf-dec]: https://blog.cloudflare.com/project-quantum-leap/
[f203]: https://csrc.nist.gov/pubs/fips/203/final
[f204]: https://csrc.nist.gov/pubs/fips/204/final
[f205]: https://csrc.nist.gov/pubs/fips/205/final
[nist-roadmap]: https://csrc.nist.gov/pubs/ir/8547/final
[rfc]: https://www.rfc-editor.org/rfc/rfc10024.html
[cf-support]: https://developers.cloudflare.com/ssl/post-quantum-cryptography/pqc-support/
[cf-origin]: https://developers.cloudflare.com/ssl/post-quantum-cryptography/pqc-to-origin/
[apple]: https://support.apple.com/guide/security/tls-security-sec100a75d12/web
[openssl]: https://www.openssl-library.org/news/openssl-3.5-notes/
[bun]: https://bun.com/docs/runtime/http/tls
[node24]: https://nodejs.org/en/blog/release/v24.5.0
[node22]: https://nodejs.org/en/blog/release/v22.20.0
[issue-ingress]: https://github.com/postdot/postdot/issues/166
[issue-release]: https://github.com/postdot/postdot/issues/167
[issue-rotation]: https://github.com/postdot/postdot/issues/168
[issue-backup]: https://github.com/postdot/postdot/issues/169
[issue-oidc]: https://github.com/postdot/postdot/issues/170
