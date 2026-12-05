<!-- cspell:words selfh Gitea Forgejo Immich getopenpost openpost EDPB -->

# Postdot adoption signals

Draft decision, 2026-12-05. Sources and counts checked on that date.

Use registry and repository aggregates now. Keep the image, CLI, n8n node and MCP free of
maintainer telemetry. Review the existing public-site tracker separately. Revisit collection
only when the answer would change a specific release or compatibility decision.

## Signals available today

| Signal | Snapshot | What it measures |
| --- | ---: | --- |
| [GHCR image][ghcr] | 1,441 total downloads | Registry activity, including automated pulls |
| GHCR daily graph | 1,359 across 30 bars, including Dec 5 | Includes a partial day |
| npm CLI | 1,129 in 7 days, 1,990 in 30 days | Package fetches |
| npm n8n node | 373 in 7 days, 865 in 30 days | Package fetches |
| GitHub views | 88 views, 51 unique | Repository visits |
| GitHub clones | 4,602 clones, 600 unique | Git activity, including automation |
| Latest release assets | 3 downloads across 4 assets | GitHub, alpha.16 |
| GitHub stars and forks | 9 stars, 0 forks | Public interest and forks |
| Umami, n8n installs, MCP usage | No count obtained | Separate access or metric needed |

npm windows ended Dec 4 (Nov 28 and Nov 5 starts). GitHub traffic spans Nov 21 to Dec 4 UTC.
The leading referrers were selfh.st (14 views, 14 unique), postdot.app (9, 1),
GitHub (3, 3) and Google (2, 2). The repo overview had 48 views, 31 unique.
CI, upgrades, mirrors and repeated downloads can inflate or hide activity. These counts
cannot be added together or converted into people, running instances or successful posts.

Read [GitHub traffic][traffic] with repository push access. Get the precise GHCR total
from the package page's title attribute and chart counts from its HTML. The Packages API
requires package access (this credential returned 403) and its documented response
does not expose pull totals. OCI distribution endpoints list tags and serve manifests.
GitHub release asset downloads are a separate channel. On alpha.16 the environment
example, Studio archive and checksum file had one download each. The Compose file had zero.

```sh
repo=postdot/postdot
gh api "repos/$repo" --jq '{stars:.stargazers_count,forks:.forks_count}'
for metric in views clones popular/referrers popular/paths; do
  gh api "repos/$repo/traffic/$metric"
done
gh api "repos/$repo/releases" --paginate --jq '.[].assets[] | {name,download_count}'
gh api orgs/postdot/packages/container/postdot
curl -fsSL "https://github.com/$repo/pkgs/container/postdot" |
  rg -A1 'Total downloads|data-merge-count'
for window in last-week last-month; do
  for package in cli n8n-nodes-postdot; do
    curl -fsS "https://api.npmjs.org/downloads/point/$window/@postdot/$package"
  done
done
```

The [npm Downloads API][npmapi] also offers `range/<start>:<end>/<package>`.
The [n8n community node documentation][n8nverify] describes distribution through the node
panel and the creator submission process. Check the package in the n8n Creator Portal
under **Community Nodes** for verification status and any private reporting. No public
maintainer-facing unique-install or workflow-execution API was verified. Use the same
npm package count as the public n8n proxy, even if a directory repeats it.

With an authorized [self-hosted Umami token][umamiauth], open **Websites → postdot.app**
and select a date range and the docs path prefix. For site totals, use:

```sh
# UMAMI_BASE and UMAMI_WEBSITE_ID identify the owner's instance and website.
# Obtain UMAMI_TOKEN from POST /api/auth/login with the owner's Umami credentials.
curl -fsS -H "Authorization: Bearer $UMAMI_TOKEN" "$UMAMI_BASE/api/websites"
curl -fsS -G -H "Authorization: Bearer $UMAMI_TOKEN" \
  --data-urlencode "startAt=$START_MS" --data-urlencode "endAt=$END_MS" \
  "$UMAMI_BASE/api/websites/$UMAMI_WEBSITE_ID/stats"
```

No authenticated Umami count was retrieved. The [live tracker][live] returned JavaScript.
The [loader][loader] and [deployment workflow][deploy] show that configured builds send
page and performance events with Do Not Track enabled. A declined or unanswered choice
loads cookieless `/s.js`. Acceptance loads `/p.js` with performance and `/r.js` with
replay/heatmaps sampled at 15%, moderate masking and a five-minute cap. The
[website privacy notice][siteprivacy] and Privacy settings describe the choice.
The script check verifies availability. Dashboard counts require account access.

## Comparator findings

Unverified indicates a gap in the reviewed sources. The controls apply to the named
collection. Release checks, licence calls and operator-owned metrics can use other controls.

| Project | Default and data | Disclosure, control and response |
| --- | --- | --- |
| Postiz | App tracker gated by Stripe key | [Source][postiz], [2024 opt-out request][postiz427] |
| Mixpost | Lite usage reporting unverified | [Lite source][mixpost], [paid tiers][mixterms] |
| OpenPost | Diagnostics on, product analytics off | [Diagnostics][opdiag], [analytics][optele] |
| Stalwart | Operator metrics and tracing | [Telemetry docs][stalwart], [licensing][stallic] |
| Next.js | On, framework/command/build metrics | [Notice and docs][next], [2025 thread][nxr] |
| Nuxt | First-run choice, tool and build metrics | [Prompt and code][nuxt] |
| Astro | On, command/version/build features | [First-run notice and docs][astro] |
| Homebrew | On, package and environment statistics | [Docs][brew], [2017 interview][brewback] |
| Plausible CE | Operator-owned website metrics | [Self-host docs][plausible] |
| Umami | On, build metadata and version pixel | [Docs][umami], [build payload][umcode] |
| n8n | On, workflows/nodes and execution metadata | [Self-host docs][n8n], [2025 thread][n8nr] |
| Supabase | Server off, CLI on | [Server docs][supabase], [CLI docs][supacli] |
| Grafana | On, usage and instance statistics | [Config docs][grafana], [2021 issue][grafissue] |
| Gitea | Release check on | [Config reference][gitea] |
| Forgejo | DNS release check on | [Config reference][forgejo] |
| Immich | Release check on, sends channel | [Service][immich], [2024 opt-out thread][immr] |
| Mastodon | Public federation stats, release check | [API][mastodon], [update code][mastup] |
| Ghost | Version check on in v6.81.2 | [Current code][ghost], [forum][ghostr] |

- **Postiz:** The current frontend layout gates Plausible page analytics on
  `STRIPE_PUBLISHABLE_KEY`, empty in the self-host sample. The 2024 issue reported both
  Plausible and PostHog in an older build and requested opt-in. It went stale in May 2025.
  Framework build telemetry is a separate question.
- **Mixpost and Stalwart:** Mixpost's public Lite source provided no verified adoption
  switch or payload. Paid licensing has separate terms. Stalwart documents operator-configured
  traces, metrics and exporters. Leave exporters unconfigured to avoid those exports.
  Enterprise licensing has its own outbound renewal path.
- **OpenPost:** The matching project is `getopenpost/openpost`, the AGPL social scheduler
  with MCP. Self-hosted product analytics require `OPENPOST_TELEMETRY_ENABLED=true`
  and an operator-owned PostHog project. Events cover page and workflow milestones
  and sanitized errors. Default maintainer diagnostics include a random installation ID,
  build, operation, provider/status, driver and sanitized error/stack metadata. Set
  `OPENPOST_DIAGNOSTICS_ENABLED=false` to stop and clear pending reports. The project
  discloses the change in docs and release notes.
- **Next.js, Nuxt and Astro:** Next.js reports commands, versions, environment and
  project/build features. Use `next telemetry disable` or `NEXT_TELEMETRY_DISABLED=1`.
  Nuxt reports commands, versions, OS/CI, public modules and build timing/size.
  Use `nuxt telemetry disable`, `NUXT_TELEMETRY_DISABLED=1` or `telemetry: false`.
  Astro also reports CLI/environment and configuration features. Use
  `astro telemetry disable` or `ASTRO_TELEMETRY_DISABLED=1`.
- **Homebrew:** Installation/build statistics and environment categories. Use
  `brew analytics off` or `HOMEBREW_NO_ANALYTICS=1`. The maintainer described backlash
  over opt-out in 2017. Current docs describe the EU collection system and IP handling.
- **Plausible CE and Umami:** Remove the tracking script to stop website measurement
  with either product. No automatic maintainer report or corresponding CE switch was
  verified for Plausible. Umami's own telemetry is opt-out via `DISABLE_TELEMETRY=1`.
  Source shows build metadata (Umami/Node/OS, architecture, Docker/CI) and a version
  pixel in the dashboard. Its update check has a separate `DISABLE_UPDATES=1`.
- **n8n and Supabase:** n8n documents diagnostics under self-hosted security, including
  instance and technical usage identifiers. Use `N8N_DIAGNOSTICS_ENABLED=false`. Disable
  notifications separately with `N8N_VERSION_NOTIFICATIONS_ENABLED=false` and set
  `N8N_TEMPLATES_ENABLED=false` if also disabling the template service. Supabase
  documents zero server telemetry and CLI command/runtime metrics. Use
  `supabase telemetry disable`, `SUPABASE_TELEMETRY_DISABLED=1` or `DO_NOT_TRACK=1`.
- **Grafana:** Reports counters and instance/environment information to Grafana Labs.
  Use `[analytics] reporting_enabled = false` or `GF_ANALYTICS_REPORTING_ENABLED=false`.
  Update checks have independent switches. GitLab requested that its bundled Grafana
  disable reporting and update checks in 2021.
- **Gitea and Forgejo:** Gitea fetches a JSON feed. Forgejo queries a release DNS TXT record.
  Both expose network metadata to the receiver. Disable `[cron.update_checker]` with
  `ENABLED = false`. No separate maintainer adoption report was verified.
- **Immich and Mastodon:** Immich fetches release metadata with a channel query and
  no installation ID in that request. Turn off **New Version Check** in server settings.
  Its operator-owned Prometheus metrics serve a separate purpose. Mastodon exposes
  server metadata and aggregate activity to peers or crawlers. Its standard update
  feed sends the installed version and can be disabled with an empty `UPDATE_CHECK_URL`.
  Activity visibility is controlled separately in administration settings. [Upgrade docs][mastoff]
- **Ghost:** Ghost v6.81.2 (5 December 2026) sends the version as `ghost_version` to
  the Foundation release service. Set `updateCheck.enabled=false` in Ghost config to
  disable the check. The [v5 privacy file][ghost5] documented usage statistics in
  the check, and `privacy.useUpdateCheck=false` omitted those statistics. The linked
  forum thread shows operator concern about outbound requests.

No public backlash was verified in this review for Mixpost, OpenPost, Stalwart, Nuxt,
Astro, Plausible, Umami, Supabase, Gitea, Forgejo or Mastodon.

## Decision per surface

| Surface | Now | Later, with a specific decision to inform |
| --- | --- | --- |
| Image/API/worker | Read GHCR and GitHub | Optional weekly report from one server per instance |
| CLI | Read npm downloads | Server setting commands only |
| n8n node | Read npm downloads | No node reporting |
| MCP | Read opt-in feedback | No MCP reporting or per-tool counters |
| Public docs | Read existing Umami aggregates | Page path and aggregate counts only |

**Now, with zero new collection.** Save weekly snapshots through two release cycles.
Compare windows and annotate releases and CI bursts. Add an optional link to a GitHub
discussion or a private registration form if the owner wants direct evidence.
Ask for install method, version family and whether the operator has published a first
post. Email is optional for requested follow-up. Obtain separate newsletter consent,
confirm the email and provide one-click unsubscribe. Count responses independently of
visits and downloads. Delete registration responses after 90 days unless the operator
agrees to a longer follow-up. Store form submissions or subscriber counts in their
respective admin dashboards. There is no existing registration or newsletter count here.

**Next, if operators ask for release notices.** Offer a manual check against a cacheable
public release manifest. Today, run
`gh api 'repos/postdot/postdot/releases?per_page=1' --jq '.[0].tag_name'`
for the latest published release including prereleases. Compare the installed version
locally. A later automatic check would be its own opt-in runtime setting and would fetch
the same static manifest. A maintainer endpoint could count requests or estimate weekly
active installations under a one-request-per-week assumption, but retries, NAT, caches
and multiple replicas break that assumption. Transport still exposes source IP. Do not
retain IP or a fingerprint to deduplicate. A useful version check can work without
collecting installation IDs, versions or even maintaining a request counter.

**Later, only if version-support planning warrants it.** A proposed report consists of
schema version, ISO week, installed major/minor release family and a random 128-bit
token newly generated each week. The token permits retry deduplication within that week.
Keep one shared token per installation and use one sender across replicas. Keep token
rows for at most 14 days, then retain only weekly version/cohort totals for up to
12 months. Suppress small cells in any public report. Exclude content, identities,
domains, URLs, credentials, per-feature activity, diagnostics, IP and User-Agent from
stored analytics. Label the denominator as opted-in reporting installations. Weekly
tokens limit linkage, but the ingress can still see IP and the token is pseudonymous.

**Runtime control.** Propose an installation-admin-only **Share weekly usage counts**
toggle in Studio under **Settings → Diagnostics**, with a payload preview and last
successful send date. The same persisted setting is read and written via an
authenticated installation settings API and by `postdot settings usage-reporting
status|enable|disable` against that API. These are proposed interfaces. Off is the
default for new and existing instances, including upgrades. A seed like
`POSTDOT_USAGE_REPORTING_DEFAULT=off` initializes new instances once. An enabled seed
may preselect a setup choice after disclosure. It must not bypass affirmative consent.
The saved choice always wins on every restart. Turning off takes effect without a
restart, cancels pending sends and retries, and deletes the local reporting token.
A request already delivered cannot be recalled. Publishing and offline use work either
way. A later update check gets its own equivalent runtime control.

Proposed product disclosure for the pilot:

> Share a weekly count with the Postdot maintainers to help decide which release
> families to support. When enabled, your server sends its major and minor version,
> the reporting week, a format version and a random code that changes each week.
> The receiver sees your IP address when connecting and does not keep it for analytics.
> We delete codes within 14 days and keep weekly totals for up to 12 months. This is
> optional. Turn it off anytime in Settings → Diagnostics.

**Docs follow-up.** Review the deployed Umami settings and collection payload against
the French audience-measurement exemption. Narrow collection to an allowlisted docs
path and coarse referrer origin if needed for navigation decisions. Strip query strings,
fragments, identifiers and free text. Turn off performance capture, replay and heatmaps
unless a specific usability study needs them. Use a separate affirmative choice for
any replay study, with a stated sample, expiry, masking verification and deletion
policy. If the exemption is unavailable, gate all audience collection behind consent.
Privacy settings should allow withdrawal at runtime and stop the tracker on reload.
The deployment variables configure availability, while the visitor controls consent.
Do Not Track is a useful additional signal. It does not replace the required choice.

## EU privacy basis

- **Without consent:** Read aggregate publisher dashboards that contain no identifiable
  records. For necessary delivery and security logs, use only the data and short
  retention justified by the purpose, with a documented GDPR basis such as legitimate
  interests after necessity and balancing. A functional, requested update check can
  be assessed on its own merits. Reusing its logs for adoption is a separate purpose.
  GDPR Articles 5, 6, 13 and 21 cover minimization, basis, notice and objection.
  [GDPR, 27 April 2016][gdpr]
- **Consent and access to devices:** Article 5(3) applies to storing or accessing
  information in terminal equipment even if the information is non-personal.
  Communication-only access and access strictly necessary for an explicitly requested
  service have narrow exemptions. Cookies, pixels, fingerprinting and app/server
  reporting that retrieves terminal information need an assessment under national
  implementation. A legitimate-interest basis under GDPR cannot override ePrivacy.
  Get specific, informed, affirmative, revocable agreement before optional reporting
  where scope is uncertain, and before replay or non-exempt web analytics. An admin's
  product choice does not authorize collection about other users. In France, narrow
  first-party audience measurement may qualify if limited to the publisher's audience,
  producing anonymous statistics with no cross-site tracking or reuse. CNIL recommends
  at most 13 months for tracker lifetime and 25 months for collected information.
  [ePrivacy, 2002 as amended in 2009][ep]
  [EDPB final guidelines, 7 October 2024][edpb] [CNIL audience measurement][cnil]
- **IP handling:** Assume a dynamic address can be personal data where the operator
  has legal means to identify the person. The receiver, CDN and proxy can see the
  source IP even when the JSON contains no IP. Exclude it and forwarded headers from
  telemetry storage and standard access logs at each hop. If a separate short-lived
  security log is necessary, segregate it and document its basis, access and expiry.
  Hashing IPs or rotating identifiers does not by itself anonymize them. Publish the
  controller, purpose, recipients/processors, transfers, retention and rights before
  collection. Check processor contracts and transfer safeguards where applicable.
  [GDPR recital 30 and Articles 13, 28 and 44][gdpr] [Breyer, 19 October 2016][breyer]

[ghcr]: https://github.com/postdot/postdot/pkgs/container/postdot
[traffic]: https://docs.github.com/en/rest/metrics/traffic
[npmapi]: https://github.com/npm/registry/blob/main/docs/download-counts.md
[n8nverify]: https://docs.n8n.io/integrations/community-nodes/
[umamiauth]: https://docs.umami.is/docs/api/authentication
[live]: https://postdot.app/s.js
[loader]: ../../apps/docs/src/components/analytics.tsx
[deploy]: ../../.github/workflows/docs-deploy.yml
[siteprivacy]: https://postdot.app/privacy
[postiz]: https://github.com/gitroomhq/postiz-app/tree/main/apps/frontend/src/app
[postiz427]: https://github.com/gitroomhq/postiz-app/issues/427
[mixpost]: https://github.com/inovector/mixpost
[mixterms]: https://mixpost.app/self-hosted
[opdiag]:
  https://github.com/getopenpost/openpost/blob/main/docs/reference/configuration/diagnostics.md
[optele]:
  https://github.com/getopenpost/openpost/blob/main/docs/reference/configuration/telemetry.md
[stalwart]: https://stalw.art/docs/telemetry/
[stallic]: https://stalw.art/docs/faq/licensing/
[next]: https://nextjs.org/telemetry
[nxr]: https://www.reddit.com/r/nextjs/comments/1jjxu3e/
[nuxt]: https://github.com/nuxt/telemetry
[astro]: https://astro.build/telemetry/
[brew]: https://docs.brew.sh/Analytics
[brewback]: https://manifest.fm/1
[plausible]: https://plausible.io/self-hosted-web-analytics
[umami]: https://docs.umami.is/docs/environment-variables#disable_telemetry
[umcode]: https://github.com/umami-software/umami/blob/master/scripts/telemetry.js
[n8n]: https://docs.n8n.io/deploy/host-n8n/configure-n8n/security/control-telemetry
[n8nr]: https://www.reddit.com/r/n8n/comments/1lsyzw8/
[supabase]: https://supabase.com/docs/guides/self-hosting#telemetry
[supacli]: https://supabase.com/docs/guides/local-development/cli/getting-started
[grafana]: https://grafana.com/docs/grafana/latest/setup-grafana/configure-grafana/
[grafissue]: https://gitlab.com/gitlab-org/gitlab/-/issues/33618
[gitea]: https://docs.gitea.com/administration/config-cheat-sheet/
[forgejo]: https://forgejo.org/docs/latest/admin/config-cheat-sheet/
[immich]: https://github.com/immich-app/immich/blob/main/server/src/services/version.service.ts
[immr]: https://github.com/immich-app/immich/discussions/11443
[mastodon]: https://docs.joinmastodon.org/methods/instance/
[mastup]:
  https://github.com/mastodon/mastodon/blob/main/app/services/software_update_check_service.rb
[mastoff]: https://docs.joinmastodon.org/admin/upgrading/
[ghost]: https://github.com/TryGhost/Ghost/tree/v6.81.2/ghost/core/server/services/update-check
[ghost5]: https://app.unpkg.com/ghost@5.117.0/files/PRIVACY.md
[ghostr]: https://forum.ghost.org/t/36218
[gdpr]: https://eur-lex.europa.eu/eli/reg/2016/679/oj
[ep]: https://eur-lex.europa.eu/legal-content/EN/TXT/?uri=CELEX%3A02002L0058-20091219
[edpb]: https://www.edpb.europa.eu/documents/530_en
[cnil]: https://www.cnil.fr/fr/node/677
[breyer]: https://eur-lex.europa.eu/legal-content/EN/TXT/?uri=CELEX%3A62014CJ0582
