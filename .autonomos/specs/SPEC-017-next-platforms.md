<!-- cspell:ignore fediverse Lemmy Misskey Sharkey PieFed -->

# SPEC-017 Next platforms worth adding

Status: accepted and deferred (owner, 2026-11-20). Owner: Providers. Source: ISSUE-213.
Not scheduled now: Studio, UX and technical work and the Studio agent study come first.

## Problem

Each new platform costs a provider package, a channel profile, docs, tests and upkeep when
the platform changes. It only pays off if a person running their own instance can connect
it alone, in minutes, without an approval process meant for companies. Competitors' most
requested platforms (ISSUE-213) mix easy ones with ones that are closed to individuals.

## Criteria

1. **Self-serve:** a person connects their own account without a review, audit or
   commercial agreement. Decisive: if not, the platform is out, whatever the demand.
2. **Setup effort:** minutes and steps, as recorded in `providers/setup-effort.mdx`.
3. **Demand:** votes on competitors' trackers and requests from the owner's audience.
4. **Cost to build and keep:** reuse of an existing adapter, API stability.

## Findings (checked 2026-11-20)

| Platform                        | Self-serve for one person                                                                                               | Setup                                                                | Build cost                                       | Demand                                | Verdict                    |
| ------------------------------- | ----------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- | ------------------------------------------------ | ------------------------------------- | -------------------------- |
| Pixelfed                        | Yes: per-instance app, Mastodon-compatible API                                                                          | Minutes, like Mastodon                                               | Low: reuse the Mastodon adapter, images required | Highest vote on Postiz (#510, 18)     | **First wave**             |
| Threads                         | Yes for one's own account: a Meta app in development mode with the account as tester; review only to serve other people | Same path as Instagram and Facebook, which Postdot already documents | Medium: container then publish, like Instagram   | High                                  | **First wave**             |
| WordPress (self-hosted or .com) | Yes: application passwords on any self-hosted site                                                                      | Minutes                                                              | Low to medium: REST posts and media              | Common among self-hosters with a blog | **First wave candidate**   |
| Ghost                           | Yes: Admin API key from an integration                                                                                  | Minutes                                                              | Low                                              | Self-hosting audience                 | **First wave candidate**   |
| Lemmy / PieFed                  | Yes: account login on the instance                                                                                      | Minutes                                                              | Medium: communities, link or text posts          | Moderate (fediverse users)            | Second wave                |
| Misskey / Sharkey               | Yes: access token from settings                                                                                         | Minutes                                                              | Low to medium                                    | Moderate                              | Second wave                |
| Tumblr                          | Yes: OAuth app registration, no review for one's own blog (to verify)                                                   | Minutes                                                              | Medium                                           | Low to moderate                       | Second wave, verify first  |
| Nostr                           | Yes: no app at all, a key and relays                                                                                    | Minutes, but key handling is unusual                                 | Medium                                           | Niche                                 | Later, if asked            |
| Reddit                          | **No**: since November 2025 new API access needs Reddit's prior approval, reviewed by hand                              | Weeks, uncertain                                                     | Medium                                           | High                                  | Out                        |
| YouTube                         | **No** for public videos: uploads from an API project that has not passed Google's compliance audit stay private        | Long (Google Cloud project, consent screen)                          | High                                             | High                                  | Out until the rule changes |
| Pinterest                       | **No** for public pins: trial access keeps pins private; public pins need Standard access granted after a video demo    | Weeks, uncertain                                                     | Medium                                           | Moderate                              | Out                        |
| TikTok                          | **No**: direct posting needs an audited application (owner experience)                                                  | Weeks                                                                | High                                             | High                                  | Out                        |
| Google Business Profile         | **No**: API access is granted on request                                                                                | Weeks                                                                | Medium                                           | Moderate                              | Out                        |

Sources: Reddit approval since November 2025 (several developer reports, Reddit's own
policy text to confirm before writing docs); YouTube `videos.insert` reference (private
lock for unverified projects created after 2020-07-28); Pinterest access tiers page and
developer forum; Threads guides and Meta's use-case page. The "Out" platforms stay listed
in the docs with the reason, so people do not ask again, and are reconsidered if a rule
changes.

## Proposal

- **First wave:** Pixelfed, then Threads. Pixelfed first because it is the most requested
  and nearly free on top of the Mastodon adapter; Threads next because Postdot already
  guides people through a Meta app for Instagram and Facebook.
- **Blogs:** WordPress and Ghost as a pair, if the owner wants Postdot to publish long-form
  posts beyond DEV.to. They fit the "one post, every channel" model with title, body and
  cover image.
- **Second wave**, after feedback on the first: Lemmy or PieFed, Misskey or Sharkey, Tumblr.
- For every new platform: a setup-effort entry, a connection guide, a channel profile with
  limits, and a live test with a real account before release, as done for Instagram.
- A short "Platforms we do not support, and why" section in the docs for Reddit, YouTube,
  Pinterest, TikTok and Google Business Profile.

## Decisions for the owner

1. **First wave.** (a) Pixelfed then Threads (recommended). (b) Pixelfed only, then decide.
   (c) Another order.
2. **Blogs.** (a) Add WordPress and Ghost after the first wave (recommended if your audience
   blogs). (b) Not now; DEV.to is enough.
3. **"Not supported, and why" page.** (a) Yes (recommended: it answers the most common
   question honestly and saves support). (b) No.
4. **Live accounts for testing.** Threads needs a Meta app and a Threads account like the
   Instagram test; Pixelfed needs an account on an instance (pixelfed.social or a test
   instance in a container, which needs no account). Which do you prefer for Pixelfed?

## Owner decisions (2026-11-20)

1. First wave when the topic resumes: Pixelfed, then Threads.
2. Blogs: WordPress and Ghost after the first wave.
3. A "Platforms we do not support yet, and why" docs page: yes.
4. Pixelfed is tested against a throwaway instance in a container, with no real account;
   platforms that allow this also get regression tests on every change.

Long-term direction: Postdot aims to support as many platforms as possible, YouTube and
TikTok included. Supporting a platform does not promise that every self-hoster can connect
it: when a platform requires an audited or approved application, the docs explain the
requirement plainly, and the "Out" verdicts above become "supported, with this platform
requirement".

Corrections:
- YouTube (2026-12-02): Google's [November 2 revision](https://developers.google.com/youtube/data/revision_history#november-2-2026)
  removes the private-only condition in the historical table. [SPEC-020](SPEC-020-youtube-publishing.md)
  tracks the integration proposal and live verification before release.
- TikTok: a test-mode application reaches only the developer's own audience and is
  harmful to use on a real channel; approval needs a website and a demo video, which suits
  a hosted service, not an individual. Document this when TikTok is added.

