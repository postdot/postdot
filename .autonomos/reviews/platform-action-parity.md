<!-- cspell:ignore favourite unfavourite unreblog crosspost threadgate -->

# Platform-Action Parity Audit

- Date: 2026-12-02
- Provenance: [GitHub #95](https://github.com/postdot/postdot/issues/95), [ADR-091](../decisions/ADR-091-static-provider-integration-modules.md), [ADR-107](../decisions/ADR-107-deleting-posts.md)
- Related: [GitHub #94](https://github.com/postdot/postdot/issues/94) (platform-side deletion), [ADR-088](../decisions/ADR-088-direct-instagram-login.md), [ADR-090](../decisions/ADR-090-bounded-project-effects-and-renewal.md)
- Scope: All 9 built-in providers on `main` (Bluesky, Mastodon, X, LinkedIn, Facebook Page, Instagram, Discord, Telegram, DEV Community), plus Custom HTTP and Manual channels

## Purpose and governing principle

ADR-107 records the owner's principle: Postdot should support everything a platform's API exposes that concerns it and makes sense (publish, edit, delete, archive or unpublish, comment or reply, read comments, like or react, repost or boost, quote, pin, read analytics, and read other post data), when reasonably feasible.

Today Postdot covers publishing across all 11 channel kinds, first comments and comment read/reply on Bluesky and Mastodon, and provider analytics on Bluesky, Mastodon, and DEV Community. Every other post-publish platform action is missing. This audit maps what each official API exposes against what Postdot implements across Studio, API, MCP, and CLI, cites primary documentation for each claim, ranks the gaps by user value and effort, and proposes a concrete implementation order starting with #94.

> Note on YouTube: YouTube is in flight on `feat/youtube-integration` (PR #106) and is not yet on `main`. Once merged, it should be appended as a 12th column (YouTube Data API v3 supports video update/metadata edit, `videos.delete`, privacy status `unlisted`/`private` unpublish, `commentThreads`/`comments` read and reply, `videos.rate`, and YouTube Analytics API, plus native `publishAt` scheduling).

## Current Postdot surface summary

| Capability | Providers supported today | Studio | API | MCP | CLI |
| --- | --- | --- | --- | --- | --- |
| Publish (text, media, formats) | All 9 built-in, Custom HTTP, Manual | Yes | Yes | Yes | Yes |
| Threads | Bluesky, Mastodon, X | Yes | Yes | Yes | Yes |
| Prepared first comment | Bluesky, Mastodon | Yes | Yes | Yes | Yes |
| Read comments and replies | Bluesky, Mastodon | Yes | Yes | No | No |
| Reply to comments | Bluesky, Mastodon | Yes | Yes | No | No |
| Post analytics | Bluesky, Mastodon, DEV Community | Yes | Yes | Yes | Yes |
| Account analytics | Bluesky (`followersCount`, `followsCount`, `postsCount`) | Yes | Yes | Yes | Yes |
| Edit published post | None | No | No | No | No |
| Delete on platform (#94) | None | No | No | No | No |
| Archive or unpublish | None | No | No | No | No |
| Like / react, repost / boost, quote, pin | None | No | No | No | No |
| Live post-data refresh (visibility, media status) | None | No | No | No | No |
| Platform-side scheduling | None (Postdot schedules locally) | No | No | No | No |

## Parity matrix (action by provider)

Legend for each cell: **API** (what the official platform API allows) / **Postdot** (what Postdot supports today).

| Action | Bluesky | Mastodon | X | LinkedIn | Facebook Page | Instagram | Discord (Bot) | Telegram (Bot) | DEV Community | Custom HTTP | Manual |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| **Publish** | **API:** Text (300 graphemes), 4 images, 1 video, link card, quote, threads. **Postdot:** Text, 4 images, 1 MP4 video, link card, threads (S/A/M/C). | **API:** Text, 4 media (images/video/audio), polls, threads, CW, visibility, quotes (4.5+). **Postdot:** Text, 4 images, 1 MP4 video, polls, threads, CW, visibility (S/A/M/C). | **API:** Text (280/25k), 4 images, video, polls, threads, quotes. **Postdot:** Text, 4 images, threads; no video or polls (S/A/M/C). | **API:** Text (3k), images, video, documents, polls, articles, member and org posts. **Postdot:** Text, images, 1 MP4 video, member and org posts (S/A/M/C). | **API:** Text, single/multi photo, video, Reels, links, polls. **Postdot:** Text, up to 10 photos; no video/Reels (S/A/M/C). | **API:** Single image, carousel (up to 10), Reels/video, Stories. **Postdot:** Single JPEG and JPEG carousel (up to 10); no Reels/Stories (S/A/M/C). | **API:** Text (2k), embeds, up to 10 attachments, polls, forum/thread posts. **Postdot:** Text, images, 1 MP4 video (S/A/M/C). | **API:** Text (4k), photo, video, album (2-10), poll, audio, document. **Postdot:** Text, photo, video, album (2-10), anonymous poll (S/A/M/C). | **API:** Markdown article, cover image, 4 tags, canonical URL, series, org, draft/published. **Postdot:** Full article publish, draft flag, tags, canonical URL, series, org (S/A/M/C). | **API:** User-defined HTTP endpoint. **Postdot:** Declarative HTTP delivery (`publication.delivery`) with signed payload and media (S/A/M/C). | **API:** None. **Postdot:** Manual checklist and external URL/receipt tracking (S/A/M/C). |
| **Edit published post** | **API:** Not supported (AT Protocol posts are immutable records). **Postdot:** No. | **API:** Yes (`PUT /api/v1/statuses/:id`, `write:statuses`). **Postdot:** No. | **API:** Not supported (UI-only for Premium). **Postdot:** No. | **API:** Yes, commentary and CTA (`POST /rest/posts/{urn}` with `X-RestLi-Method: PARTIAL_UPDATE`). **Postdot:** No. | **API:** Yes, text (`POST /{post-id}`, `pages_manage_posts`). **Postdot:** No. | **API:** Not supported (captions are immutable via API). **Postdot:** No. | **API:** Yes (`PATCH /channels/{id}/messages/{id}` for bot's own messages). **Postdot:** No. | **API:** Yes (`editMessageText`, `editMessageCaption`, `editMessageMedia`). **Postdot:** No. | **API:** Yes (`PUT /api/articles/{id}`, full article fields). **Postdot:** No. | **API:** Optional custom contract. **Postdot:** No. | **API:** None. **Postdot:** No. |
| **Delete (#94)** | **API:** Yes (`com.atproto.repo.deleteRecord`; needs delete scope). **Postdot:** No. | **API:** Yes (`DELETE /api/v1/statuses/:id`; federation best-effort). **Postdot:** No. | **API:** Yes (`DELETE /2/tweets/:id`, `tweet.write`). **Postdot:** No. | **API:** Yes (`DELETE /rest/posts/{urn}`, existing write scopes). **Postdot:** No. | **API:** Yes (`DELETE /{post-id}`, `pages_manage_posts`). **Postdot:** No. | **API:** Partial: `DELETE /{ig-media-id}` since Dec 2025 via Facebook/Unified Login only; not Direct Instagram Login. **Postdot:** No. | **API:** Yes (`DELETE /channels/{id}/messages/{id}`, bot's own messages). **Postdot:** No. | **API:** Yes (`deleteMessage` / `deleteMessages`), strict 48-hour window. **Postdot:** No. | **API:** No hard delete; unpublish only. **Postdot:** No. | **API:** Needs optional retraction event contract. **Postdot:** No. | **API:** None (user removes by hand). **Postdot:** No. |
| **Archive or unpublish** | **API:** No (delete only). **Postdot:** No. | **API:** No (visibility cannot be narrowed after publish; delete only). **Postdot:** No. | **API:** No (delete only). **Postdot:** No. | **API:** No (delete only). **Postdot:** No. | **API:** Yes (`POST /{post-id}` `is_hidden=true` or `is_published=false` for drafts). **Postdot:** No. | **API:** No (archiving is app-only). **Postdot:** No. | **API:** Thread archive (`PATCH /channels/{thread-id}` `archived=true`); messages delete only. **Postdot:** No. | **API:** No (delete only). **Postdot:** No. | **API:** Yes (`PUT /api/articles/{id}` with `published: false`; admin `PUT /api/articles/{id}/unpublish`). **Postdot:** No. | **API:** Optional custom contract. **Postdot:** No. | **API:** None. **Postdot:** No. |
| **Comment or reply** | **API:** Yes (`createRecord` with `reply` strongRef). **Postdot:** First comment (S/A/M/C) and replies (S/A). | **API:** Yes (`POST /api/v1/statuses` with `in_reply_to_id`). **Postdot:** First comment (S/A/M/C) and replies (S/A). | **API:** Yes (`POST /2/tweets` with `reply.in_reply_to_tweet_id`, `tweet.write`). **Postdot:** Threads only; no first comment or comment replies. | **API:** Yes (`POST /rest/socialActions/{urn}/comments`, needs Community Management API). **Postdot:** No. | **API:** Yes (`POST /{post-id}/comments`, `pages_manage_engagement`). **Postdot:** No. | **API:** Yes (`POST /{ig-media-id}/comments`, `POST /{comment-id}/replies`, `instagram_business_manage_comments`). **Postdot:** No. | **API:** Yes (`POST /channels/{id}/messages` with `message_reference`, or start thread). **Postdot:** No. | **API:** Yes (`sendMessage` with `reply_parameters`). **Postdot:** No. | **API:** No public API to post comments (read-only). **Postdot:** No. | **API:** Optional custom contract. **Postdot:** No. | **API:** None. **Postdot:** No. |
| **Read comments / replies** | **API:** Yes (`app.bsky.feed.getPostThread`). **Postdot:** Yes (Studio, API; not MCP/CLI). | **API:** Yes (`GET /api/v1/statuses/:id/context`). **Postdot:** Yes (Studio, API; not MCP/CLI). | **API:** Yes (`GET /2/tweets/search/recent` by `conversation_id`, pay-per-use/paid). **Postdot:** No. | **API:** Yes (`GET /rest/socialActions/{urn}/comments`, Community Management API). **Postdot:** No. | **API:** Yes (`GET /{post-id}/comments`, `pages_read_engagement` + `pages_read_user_content`). **Postdot:** No. | **API:** Yes (`GET /{ig-media-id}/comments`, `GET /{comment-id}/replies`, manage comments scope). **Postdot:** No. | **API:** Yes (`GET /channels/{id}/messages` with `READ_MESSAGE_HISTORY` and `MESSAGE_CONTENT` intent). **Postdot:** No. | **API:** Limited: Bot API has no arbitrary history fetch; only incoming updates in linked discussion groups. **Postdot:** No. | **API:** Yes (`GET /api/comments?a_id={id}`). **Postdot:** No. | **API:** None. **Postdot:** No. | **API:** None. **Postdot:** No. |
| **Like / react** | **API:** Yes (`app.bsky.feed.like` record; needs like scope). **Postdot:** No. | **API:** Yes (`POST /api/v1/statuses/:id/favourite`, `write:favourites`). **Postdot:** No. | **API:** Yes (`POST /2/users/:id/likes`, `like.write`). **Postdot:** No. | **API:** Yes (`POST /rest/reactions`, Community Management API). **Postdot:** No. | **API:** Deprecated/restricted for Pages via Graph API. **Postdot:** No. | **API:** Not supported via API. **Postdot:** No. | **API:** Yes (`PUT /channels/{id}/messages/{id}/reactions/{emoji}/@me`, `ADD_REACTIONS`). **Postdot:** No. | **API:** Yes (`setMessageReaction`). **Postdot:** No. | **API:** Yes (`POST /api/reactions` / `POST /api/reactions/toggle`, requires admin/elevated key on Forem). **Postdot:** No. | **API:** None. **Postdot:** No. | **API:** None. **Postdot:** No. |
| **Repost / boost** | **API:** Yes (`app.bsky.feed.repost` record; needs repost scope). **Postdot:** No. | **API:** Yes (`POST /api/v1/statuses/:id/reblog`, `write:statuses`). **Postdot:** No. | **API:** Yes (`POST /2/users/:id/retweets`, `tweet.write`). **Postdot:** No. | **API:** Yes (`POST /rest/posts` with `reshareContext`). **Postdot:** No. | **API:** Not supported (re-sharing arbitrary posts via API is restricted). **Postdot:** No. | **API:** Not supported via API. **Postdot:** No. | **API:** Cross-post in Announcement channels (`POST .../crosspost`). **Postdot:** No. | **API:** Yes (`forwardMessage` / `copyMessage` to another chat). **Postdot:** No. | **API:** Not applicable. **Postdot:** No. | **API:** None. **Postdot:** No. | **API:** None. **Postdot:** No. |
| **Quote** | **API:** Yes (`app.bsky.embed.record` in `app.bsky.feed.post`). **Postdot:** No. | **API:** Yes in Mastodon 4.5+ (`quoted_status_id` on `POST /api/v1/statuses`). **Postdot:** No. | **API:** Yes (`quote_tweet_id` on `POST /2/tweets`, `tweet.write`). **Postdot:** No. | **API:** Yes (reshare with `commentary` via `reshareContext`). **Postdot:** No. | **API:** No native quote-post API. **Postdot:** No. | **API:** Not supported via API. **Postdot:** No. | **API:** Message reply/forward (`message_reference`). **Postdot:** No. | **API:** `reply_parameters.quote` when replying. **Postdot:** No. | **API:** Not applicable. **Postdot:** No. | **API:** None. **Postdot:** No. | **API:** None. **Postdot:** No. |
| **Pin / unpin** | **API:** Yes (`putRecord` on `app.bsky.actor.profile` `pinnedPost`; needs profile scope). **Postdot:** No. | **API:** Yes (`POST /api/v1/statuses/:id/pin` and `/unpin`, `write:accounts`). **Postdot:** No. | **API:** Not supported in public API v2. **Postdot:** No. | **API:** Not supported in public API. **Postdot:** No. | **API:** Not supported via Graph API (`is_pinned` is read-only/deprecated). **Postdot:** No. | **API:** Not supported via API. **Postdot:** No. | **API:** Yes (`PUT`/`DELETE /channels/{id}/pins/{id}`, `MANAGE_MESSAGES`). **Postdot:** No. | **API:** Yes (`pinChatMessage` / `unpinChatMessage`, admin pin right). **Postdot:** No. | **API:** Not supported via public API. **Postdot:** No. | **API:** None. **Postdot:** No. | **API:** None. **Postdot:** No. |
| **Post analytics** | **API:** Public counters (`likeCount`, `replyCount`, `repostCount`, `quoteCount`, `bookmarkCount`). **Postdot:** Yes, all 5 metrics (S/A/M/C). | **API:** Status counters (`favourites_count`, `reblogs_count`, `replies_count`). **Postdot:** Yes, all 3 metrics (S/A/M/C). | **API:** `public_metrics`, `non_public_metrics`, `organic_metrics` on `GET /2/tweets/:id` (pay-per-use/paid). **Postdot:** No. | **API:** Org `organizationalEntityShareStatistics`; Member `memberCreatorPostAnalytics` (both gated by Community Management API). **Postdot:** No. | **API:** `GET /{post-id}/insights` (impressions, reach, reactions, clicks; `read_insights` + `pages_read_engagement`). **Postdot:** No. | **API:** `GET /{ig-media-id}/insights` (views, reach, likes, comments, shares, saved; `instagram_business_manage_insights`). **Postdot:** No. | **API:** No post analytics API (reaction counts on message fetch only). **Postdot:** No. | **API:** Bot API has no channel view/share stats (MTProto only). **Postdot:** No. | **API:** `comments_count`, `public_reactions_count`, `page_views_count` on `GET /api/articles/me`. **Postdot:** Yes, all 3 metrics (S/A/M/C). | **API:** None. **Postdot:** No. | **API:** None. **Postdot:** No. |
| **Account analytics** | **API:** `followersCount`, `followsCount`, `postsCount`. **Postdot:** Yes, all 3 metrics (S/A/M/C). | **API:** `followers_count`, `following_count`, `statuses_count` on `GET /api/v1/accounts/verify_credentials`. **Postdot:** No. | **API:** `public_metrics` on `GET /2/users/:id` (followers, following, tweet, listed, like counts). **Postdot:** No. | **API:** `organizationalEntityFollowerStatistics`, `organizationPageStatistics`, `memberFollowersCount` (Community Management API). **Postdot:** No. | **API:** `GET /{page-id}/insights` (page views, impressions, follows, engagement; `read_insights`). **Postdot:** No. | **API:** `GET /{ig-user-id}/insights` (reach, views, accounts engaged, follower demographics; `instagram_business_manage_insights`). **Postdot:** No. | **API:** Guild member counts (`approximate_member_count` on `GET /guilds/{id}?with_counts=true`). **Postdot:** No. | **API:** `getChatMemberCount` only. **Postdot:** No. | **API:** No account analytics endpoint (`GET /api/followers/users` paginated list only). **Postdot:** No. | **API:** None. **Postdot:** No. | **API:** None. **Postdot:** No. |
| **Read other post data** | **API:** `app.bsky.feed.getPosts` (live labels, threadgate, embed state, indexedAt). **Postdot:** Only counters during analytics collection. | **API:** `GET /api/v1/statuses/:id` (visibility, edited_at, pinned, poll votes, media). **Postdot:** Only counters during analytics collection. | **API:** `GET /2/tweets/:id` (edit_history_tweet_ids, reply_settings, media status). **Postdot:** No. | **API:** `GET /rest/posts/{urn}` (lifecycleState, visibility, distribution). **Postdot:** No. | **API:** `GET /{post-id}` (permalink_url, is_published, is_hidden, shares). **Postdot:** No. | **API:** `GET /{ig-media-id}` (permalink, media_url, like_count, comments_count, is_comment_enabled). **Postdot:** No. | **API:** `GET /channels/{id}/messages/{id}` (pinned, edited_timestamp, reactions, thread). **Postdot:** No. | **API:** No general `getMessage` method in Bot API. **Postdot:** No. | **API:** `GET /api/articles/me/all` (published state, edited_at, reading_time, canonical_url). **Postdot:** Only metrics during analytics collection. | **API:** None. **Postdot:** No. | **API:** None. **Postdot:** No. |
| **Platform-side scheduling** | **API:** Not supported. **Postdot:** Local scheduler. | **API:** Yes (`scheduled_at` on `POST /api/v1/statuses`, `/api/v1/scheduled_statuses`; min 5 min ahead). **Postdot:** Local scheduler. | **API:** Not supported in public API v2. **Postdot:** Local scheduler. | **API:** Not supported in public API. **Postdot:** Local scheduler. | **API:** Yes (`published=false` + `scheduled_publish_time`, 10 min to 30 days ahead). **Postdot:** Local scheduler. | **API:** Not supported via API. **Postdot:** Local scheduler. | **API:** Not supported (Scheduled Events are calendar events, not messages). **Postdot:** Local scheduler. | **API:** Not supported in Bot API. **Postdot:** Local scheduler. | **API:** Drafts (`published: false`), no native timed schedule. **Postdot:** Local scheduler. | **API:** Not applicable. **Postdot:** Local scheduler. | **API:** Not applicable. **Postdot:** Local reminder. |

Surface abbreviations: **S** = Studio, **A** = API, **M** = MCP, **C** = CLI.

## Provider notes, scopes, limits, and primary sources

### 1. Bluesky (AT Protocol)

- **Postdot today:** Publishes text, up to 4 images, 1 MP4 video, external link cards, and threads (`packages/bluesky`). Supports prepared first comments, comment thread reading (`app.bsky.feed.getPostThread`), and replies. Collects 5 post metrics and 3 account metrics via the public AppView (`public.api.bsky.app`).
- **Current OAuth scopes:** `atproto`, `repo:app.bsky.feed.post?action=create`, `blob:image/*`, `blob:video/mp4`, `rpc:com.atproto.repo.uploadBlob?aud=*`, `rpc:app.bsky.video.getUploadLimits?aud=*`.
- **Scope and API constraints for new actions:**
  - Deleting posts requires adding `repo:app.bsky.feed.post?action=delete` (existing connections must reconnect to grant it).
  - Likes and reposts require `repo:app.bsky.feed.like?action=create&action=delete` and `repo:app.bsky.feed.repost?action=create&action=delete`.
  - Pinning updates `app.bsky.actor.profile` (`rkey: 'self'`, `pinnedPost` strongRef) via `com.atproto.repo.putRecord`, requiring `repo:app.bsky.actor.profile?action=update` (and reading the current profile record first to avoid clobbering bio/avatar fields).
  - Quote posts use `app.bsky.embed.record` (or `app.bsky.embed.recordWithMedia`) inside `app.bsky.feed.post` and work with the existing create scope.
  - Editing published posts is not supported by AT Protocol / Bluesky.
  - Rate limits: PDS write limits are point-based (5,000 points/hour, 35,000 points/day; create = 3 points, update = 2 points, delete = 1 point).
- **Primary sources:**
  - AT Protocol Repo XRPC (`createRecord`, `putRecord`, `deleteRecord`): https://docs.bsky.app/docs/api/com-atproto-repo-delete-record and https://docs.bsky.app/docs/api/com-atproto-repo-put-record
  - Bluesky Post, Like, Repost, Profile lexicons: https://docs.bsky.app/docs/api/app-bsky-feed-get-post-thread and https://docs.bsky.app/docs/tutorials/creating-a-post
  - AT Protocol OAuth granular scopes: https://atproto.com/specs/oauth
  - Bluesky rate limits: https://docs.bsky.app/docs/advanced-guides/rate-limits

### 2. Mastodon

- **Postdot today:** Publishes text, up to 4 images, 1 MP4 video, polls, threads, visibility, sensitive flag, spoiler text (CW), and language (`packages/mastodon`). Supports first comments, reading replies (`GET /api/v1/statuses/:id/context`), replying, and collecting 3 status counters (`favourites_count`, `reblogs_count`, `replies_count`).
- **Current OAuth scopes:** `read:accounts`, `write:media`, `write:statuses`.
- **Scope and API constraints for new actions:**
  - Delete (`DELETE /api/v1/statuses/:id`), edit (`PUT /api/v1/statuses/:id`), and boost (`POST /api/v1/statuses/:id/reblog` and `/unreblog`) all work with the existing `write:statuses` scope. No reconnect required.
  - Deletion sends a federated `Delete` activity; remote servers are asked to remove copies, which is best-effort and not guaranteed.
  - Editing requires `PUT /api/v1/statuses/:id`; visibility cannot be changed on edit, and editing a poll resets votes.
  - Account analytics (`followers_count`, `following_count`, `statuses_count`) work immediately via `GET /api/v1/accounts/verify_credentials` with the existing `read:accounts` scope.
  - Pin/unpin requires `write:accounts`; favourite/unfavourite requires `write:favourites` (existing connections would need reconnect for these two).
  - Quote posts (`quoted_status_id`, `quote_approval_policy`) require Mastodon 4.5+ (API v7); Postdot should check instance capabilities before enabling.
  - Rate limits: default 300 requests per 5 minutes per user (instance-configurable; media/delete endpoints may have stricter per-instance limits).
- **Primary sources:**
  - Statuses API (create, edit, delete, pin, favourite, reblog, context): https://docs.joinmastodon.org/methods/statuses/
  - Accounts API (`verify_credentials`): https://docs.joinmastodon.org/methods/accounts/
  - Scheduled Statuses API: https://docs.joinmastodon.org/methods/scheduled_statuses/
  - OAuth scopes: https://docs.joinmastodon.org/api/oauth-scopes/

### 3. X

- **Postdot today:** Publishes text, up to 4 images with alt text, and threads (`packages/x`). No video, no polls, no first comments, no comment reading/replying, no analytics.
- **Current OAuth scopes:** `tweet.read`, `tweet.write`, `users.read`, `offline.access`, `media.write`.
- **Scope, pricing, and API constraints for new actions:**
  - Delete (`DELETE /2/tweets/:id`), reply (`POST /2/tweets` with `reply.in_reply_to_tweet_id`), quote (`quote_tweet_id`), and repost (`POST /2/users/:id/retweets`) all use existing `tweet.write` + `users.read` scopes.
  - Likes (`POST /2/users/:id/likes`) require adding `like.write`; hiding replies (`PUT /2/tweets/:id/hidden`) uses `tweet.moderate.write`.
  - Editing tweets is not exposed in public API v2 (UI-only for X Premium). Pinning a tweet is not exposed in public API v2.
  - Reading analytics (`GET /2/tweets/:id?tweet.fields=public_metrics,non_public_metrics,organic_metrics`) and reading replies (`GET /2/tweets/search/recent`) work with `tweet.read`, but X moved API v2 to metered pay-per-use credits (replacing legacy Free/Basic/Pro tiers for new apps). Polling analytics or replies incurs direct per-request costs and strict per-15-minute rate limits, so Postdot must make X reads explicitly opt-in or manual-refresh.
- **Primary sources:**
  - Manage Tweets (`POST /2/tweets`, `DELETE /2/tweets/:id`): https://docs.x.com/x-api/posts/manage-tweets/introduction
  - Likes and Retweets: https://docs.x.com/x-api/posts/likes/introduction and https://docs.x.com/x-api/posts/retweets/introduction
  - Metrics fields (`public_metrics`, `non_public_metrics`, `organic_metrics`): https://docs.x.com/x-api/fundamentals/metrics
  - OAuth 2.0 scopes and rate limits: https://docs.x.com/resources/fundamentals/authentication/oauth-2-0/authorization-code and https://docs.x.com/x-api/fundamentals/rate-limits

### 4. LinkedIn (Member and Organization)

- **Postdot today:** Publishes text (up to 3,000 chars), images, and 1 MP4 video to Member profiles and Organization pages (`packages/linkedin`). No analytics, no comments, no edits, no deletes.
- **Current OAuth scopes:** Member: `openid`, `profile`, `w_member_social`. Organization: `openid`, `profile`, `w_organization_social`, `rw_organization_admin`.
- **Scope, app review, and API constraints for new actions:**
  - Delete (`DELETE /rest/posts/{encoded-urn}`) and edit commentary (`POST /rest/posts/{encoded-urn}` with `X-RestLi-Method: PARTIAL_UPDATE`) work with existing `w_member_social` / `w_organization_social` scopes. Only `commentary`, `contentCallToActionLabel`, `contentLandingPage`, and `adContext` are editable; media cannot be swapped after publish.
  - Reshare / quote (`POST /rest/posts` with `reshareContext`) works with existing write scopes.
  - Comments (`socialActions/{urn}/comments`), reactions (`/rest/reactions`), organization share/follower statistics (`/rest/organizationalEntityShareStatistics`, `/rest/organizationalEntityFollowerStatistics`), and member post analytics (`/rest/memberCreatorPostAnalytics`, scope `r_member_postAnalytics`) require LinkedIn's **Community Management API** product approval (separate formal review beyond "Share on LinkedIn"; self-hosters must apply per LinkedIn app).
  - LinkedIn enforces monthly `Linkedin-Version: YYYYMM` headers (versions sunset after 12 months) and `X-Restli-Protocol-Version: 2.0.0`.
- **Primary sources:**
  - Posts API (create, partial update, delete): https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/posts-api
  - Comments API: https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/comments-api
  - Reactions API: https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/reactions-api
  - Organization Share Statistics: https://learn.microsoft.com/en-us/linkedin/marketing/community-management/organizations/share-statistics
  - Member Creator Post Analytics: https://learn.microsoft.com/en-us/linkedin/marketing/community-management/members/post-statistics

### 5. Facebook Page (Graph API v26.0)

- **Postdot today:** Publishes text and up to 10 photos to a Facebook Page (`packages/facebook`, Graph API v26.0). No video/Reels, no edits, no deletes, no comments, no analytics.
- **Current OAuth permissions:** `pages_show_list`, `pages_read_engagement`, `pages_manage_posts`.
- **Scope, app review, and API constraints for new actions:**
  - Edit message (`POST /{page-id}_{post-id}` with `message`) and delete (`DELETE /{page-id}_{post-id}`) work with existing `pages_manage_posts`.
  - Reading comments (`GET /{post-id}/comments`) uses `pages_read_engagement` (plus `pages_read_user_content` for user-authored comments). Posting/replying/deleting comments (`POST /{post-id}/comments`, `DELETE /{comment-id}`) requires adding `pages_manage_engagement` (Meta App Review required for public/live apps).
  - Post and Page Insights (`GET /{post-id}/insights`, `GET /{page-id}/insights`) require `read_insights` in addition to `pages_read_engagement`. Meta periodically deprecates individual Page Insight metric names across Graph API versions, so Postdot must pin metric names to `FACEBOOK_GRAPH_VERSION`.
  - Native scheduling (`published=false`, `scheduled_publish_time` 10 minutes to 30 days ahead) is supported via `pages_manage_posts`, though Postdot schedules locally.
- **Primary sources:**
  - Page Post node (read, update, delete): https://developers.facebook.com/docs/graph-api/reference/page-post/
  - Page Feed and scheduling: https://developers.facebook.com/docs/pages-api/posts/
  - Comments edge: https://developers.facebook.com/docs/graph-api/reference/object/comments/
  - Insights API: https://developers.facebook.com/docs/graph-api/reference/insights/

### 6. Instagram (Graph API v26.0)

- **Postdot today:** Publishes single JPEG and JPEG carousels (up to 10 items) with caption and alt text (`packages/instagram`, Graph API v26.0). Supports both Direct Instagram Login (`graph.instagram.com`) and Unified / Facebook Login (`graph.facebook.com`) per ADR-088. No Reels/video, no Stories, no comments, no analytics, no delete.
- **Current OAuth permissions:** Direct login: `instagram_business_basic`, `instagram_business_content_publish`. Unified login: `instagram_basic`, `instagram_content_publish` (plus business equivalents where granted).
- **Scope, login-mode, and API constraints for new actions:**
  - **Delete (`DELETE /{ig-media-id}`):** Introduced by Meta in December 2025 for posts, Reels, and Stories, **only via Facebook / Unified Login** (`graph.facebook.com`). Direct Instagram Login (`graph.instagram.com`) does not support media deletion yet. Postdot already persists the Graph host on the credential (ADR-088), so #94 can enable removal for Unified Login connections and explain the limit clearly on Direct Login connections.
  - **Edit caption, archive, like, repost, quote, pin:** None are exposed by the Instagram Graph API.
  - **Comments and replies:** Supported on both login modes (`GET`/`POST /{ig-media-id}/comments`, `GET`/`POST /{comment-id}/replies`, `DELETE /{comment-id}`, hide or show) with `instagram_business_manage_comments` (Direct) or `instagram_manage_comments` (Facebook Login). Requires Meta App Review for non-test users.
  - **Insights (media and account):** Supported on both login modes (`GET /{ig-media-id}/insights`, `GET /{ig-user-id}/insights`) with `instagram_business_manage_insights` (Direct) or `instagram_manage_insights` (Facebook Login). Requires App Review.
- **Primary sources:**
  - Instagram Platform Content Publishing: https://developers.facebook.com/docs/instagram-platform/instagram-graph-api/content-publishing/
  - IG Media reference (read, delete, comments, insights): https://developers.facebook.com/docs/instagram-platform/reference/ig-media/
  - Comment Moderation: https://developers.facebook.com/docs/instagram-platform/instagram-graph-api/guides/comment-moderation/
  - Insights: https://developers.facebook.com/docs/instagram-platform/instagram-graph-api/reference/ig-media/insights/

### 7. Discord (Bot API)

- **Postdot today:** Publishes text, images, and 1 MP4 video using a Bot token (`packages/discord`). No edit, no delete, no pin, no reactions, no replies/threads, no comment reading.
- **Current permissions:** Bot token with `VIEW_CHANNEL`, `SEND_MESSAGES`, `ATTACH_FILES` on the target channel.
- **Permission and API constraints for new actions:**
  - Edit (`PATCH /channels/{channel.id}/messages/{message.id}`) and delete (`DELETE /channels/{channel.id}/messages/{message.id}`) work on the bot's own messages with no extra permissions and no time limit.
  - Pin/unpin (`PUT`/`DELETE /channels/{channel.id}/pins/{message.id}`) requires `MANAGE_MESSAGES` (or `PIN_MESSAGES` where split).
  - Add/remove bot reaction (`PUT`/`DELETE .../reactions/{emoji}/@me`) requires `ADD_REACTIONS` + `READ_MESSAGE_HISTORY`.
  - Replying (`message_reference`) or starting a thread from a published message (`POST /channels/{channel.id}/messages/{message.id}/threads`) requires `SEND_MESSAGES` / `CREATE_PUBLIC_THREADS`.
  - Reading replies/messages (`GET /channels/{channel.id}/messages`) requires `READ_MESSAGE_HISTORY` AND the privileged **Message Content Intent** in the Discord Developer Portal (otherwise `content` is empty for messages from other users).
  - No native post analytics API; only reaction counts on the message object and approximate guild member counts.
- **Primary sources:**
  - Message Resource (create, edit, delete, reactions): https://discord.com/developers/docs/resources/message
  - Channel Resource (pins, threads): https://discord.com/developers/docs/resources/channel
  - Gateway Intents (Message Content): https://discord.com/developers/docs/events/gateway#message-content-intent

### 8. Telegram (Bot API)

- **Postdot today:** Publishes text (`sendMessage`), single photo (`sendPhoto`), single video (`sendVideo`), 2-10 item album (`sendMediaGroup`), and anonymous regular polls (`sendPoll`) via Bot token (`packages/telegram`). No edit, no delete, no pin, no reactions, no replies.
- **Permission and API constraints for new actions:**
  - **Delete (`deleteMessage` / `deleteMessages`):** Strict **48-hour limit** from send time for standard messages (regardless of admin rights). Albums require deleting every `message_id` recorded in the execution receipt. Postdot must surface the 48-hour cutoff clearly in Studio and refuse or warn once expired.
  - **Edit (`editMessageText`, `editMessageCaption`, `editMessageMedia`):** Supported for the bot's own messages in channels/chats (requires `can_edit_messages` in channels). Albums can edit individual item captions/media by `message_id`. Polls cannot be edited, only stopped (`stopPoll`).
  - **Pin/unpin (`pinChatMessage`, `unpinChatMessage`):** Requires admin `can_pin_messages` right in groups/channels.
  - **Reactions (`setMessageReaction`):** Supported where the chat enables reactions.
  - **Read comments / post analytics:** Not available in the Bot API (no arbitrary message-history fetch; channel view/forward statistics require MTProto client APIs, not Bot API). Only `getChatMemberCount` is available for basic channel size.
- **Primary sources:**
  - Telegram Bot API (deleteMessage, editMessageText, pinChatMessage, setMessageReaction, getChatMemberCount): https://core.telegram.org/bots/api

### 9. DEV Community (Forem API v1)

- **Postdot today:** Publishes Markdown articles with title, cover image, up to 4 tags, canonical URL, series, organization ID, and `published` flag (`packages/devto`). Collects 3 article metrics (`comments`, `reactions`, `page_views`) via `GET /api/articles/me`.
- **Current auth:** User `api-key` header.
- **API constraints for new actions:**
  - **Edit (`PUT /api/articles/{id}`):** Full support for updating title, body Markdown, tags, cover image, canonical URL, series, and `published` flag.
  - **Unpublish (no hard delete):** Forem's public API has no `DELETE /api/articles/{id}`. Setting `published: false` via `PUT /api/articles/{id}` reverts the article to an unpublished draft (admin-only `PUT /api/articles/{id}/unpublish` is for Forem moderators). Studio must label this action "Unpublish on DEV" rather than "Delete".
  - **Read comments:** Supported via `GET /api/comments?a_id={article_id}` (returns nested comment tree). Creating comments via API is not supported.
  - **Reactions:** `POST /api/reactions` / `POST /api/reactions/toggle` exists in Forem API v1, but requires elevated permissions on some Forem instances; low priority compared to edit/unpublish.
  - Rate limits: Forem enforces write throttling (typically 10 requests per 30 seconds for writes, 30 requests per 30 seconds for reads).
- **Primary sources:**
  - Forem API v1 (articles create/update/unpublish, comments, reactions): https://developers.forem.com/api/v1

### 10. Custom HTTP and Manual channels

- **Custom HTTP (`packages/custom-http`):** Currently defines one event (`publication.delivery`). Supporting platform-side deletion (#94) or editing requires an optional, versioned declarative contract extension (for example `publication.retraction` and `publication.update`) configured per channel, never sent unless the channel explicitly declares the capability.
- **Manual channel:** No API by definition. All post-publish actions stay manual; Studio explains that the person updates or removes the copy directly on the external platform.

## Ranked gap analysis (user value vs effort)

| Rank | Gap (grouped by action) | User value | Effort | Feasibility | Providers unlocked | Key gates / limits |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | **Platform-side deletion / unpublish (#94)** | Critical | Medium | High | Mastodon, X, Bluesky, Discord, Telegram, LinkedIn, Facebook Page, Instagram (Unified), DEV (unpublish), Custom HTTP | Bluesky delete scope reconnect; Telegram 48 h; Instagram Unified Login only; DEV unpublish only |
| 2 | **Edit published posts** | High | Medium | High | Mastodon, LinkedIn (commentary), Facebook Page (text), Discord, Telegram, DEV Community | Reuses existing scopes/tokens; Bluesky/X/Instagram APIs do not allow edit |
| 3 | **Expand provider analytics (post + account)** | High | Medium-High | High (tiered) | Wave 1: Mastodon (account), Facebook Page, Instagram; Wave 2: X, LinkedIn | Meta `read_insights` / `instagram_business_manage_insights` review; X pay-per-use cost; LinkedIn Community Management API approval |
| 4 | **Comments & replies expansion + MCP/CLI parity** | High | Medium-High | High (tiered) | Parity: Bluesky, Mastodon (MCP/CLI); New: Facebook Page, Instagram, DEV (read), X, LinkedIn | Meta comment scopes review; X pay-per-use read cost; LinkedIn Community Management API; Discord Message Content Intent |
| 5 | **Quote posts** | Medium-High | Low-Medium | High | Bluesky, X, Mastodon 4.5+, LinkedIn (reshare with commentary) | No new scopes on Bluesky/X/Mastodon/LinkedIn; Mastodon needs 4.5+ capability check |
| 6 | **Pin / unpin published posts** | Medium | Low | High | Mastodon, Bluesky, Discord, Telegram | Mastodon `write:accounts` & Bluesky profile scope reconnect; Discord/Telegram admin rights |
| 7 | **Repost / boost and like / react** | Low-Medium | Medium | Medium-High | Mastodon, Bluesky, X, Discord, Telegram, LinkedIn | Lower priority for a publishing orchestrator; adds scopes (`like.write`, `write:favourites`, ATProto like/repost) |
| - | **Platform-side scheduling (not recommended)** | Low | High | Low (3 of 9 APIs) | Mastodon, Facebook Page only | Conflicts with Postdot's local scheduler as single source of truth; skip |

## Recommended implementation order

### Phase 0: Platform-side deletion (#94, already filed)

Follow ADR-107's fenced external effect model (ADR-090) with outcomes `removed`, `failed`, and `uncertain`, explicit capability declaration per provider (ADR-091), `publication:dispatch` + ADR-107 deletion authority, account-naming confirmation, thread-wide removal, and Studio/API/MCP/CLI parity.

Implement #94 in three provider waves (delivered: PROV-769, PROV-771 and PROV-773):

1. **Wave 1 (simplest APIs and shared foundation):**
   - **Shared removal framework** (capability contract, fenced removal job/receipt/journal facts, API/MCP/CLI/Studio per-channel "Remove from {platform}" action).
   - **Mastodon** (`DELETE /api/v1/statuses/:id`): existing `write:statuses` scope, no reconnect needed; document best-effort federation.
   - **X** (`DELETE /2/tweets/:id`): existing `tweet.write` scope, no reconnect needed; remove every recorded thread tweet.
   - **Bluesky** (`com.atproto.repo.deleteRecord`): simple XRPC call across thread records, requires adding `repo:app.bsky.feed.post?action=delete` to `BLUESKY_IMAGE_SCOPES` and prompting reconnect when an older credential lacks it.
2. **Wave 2 (existing tokens/scopes, minor provider quirks):**
   - **Discord** (`DELETE /channels/{id}/messages/{id}`): bot's own messages, no extra permission.
   - **Telegram** (`deleteMessage` / `deleteMessages`): delete every recorded message ID (albums included), enforce and explain the 48-hour cutoff in Studio and docs.
   - **LinkedIn** (`DELETE /rest/posts/{encoded-urn}`): existing `w_member_social` / `w_organization_social` scopes.
   - **Facebook Page** (`DELETE /{post-id}`): existing `pages_manage_posts` permission.
3. **Wave 3 (special semantics and optional contract):**
   - **Instagram** (`DELETE /{ig-media-id}`): enable when credential uses Unified / Facebook Login (`graph.facebook.com`); show clear explanation when connected via Direct Instagram Login (`graph.instagram.com`).
   - **DEV Community** (`PUT /api/articles/{id}` with `published: false`): expose as "Unpublish on DEV" (reversible draft state, not hard delete).
   - **Custom HTTP:** optional declarative retraction event (`publication.retraction`) for channels that configure it.

### Next gaps filed as GitHub issues (after #94)

Each gap is grouped by shared Postdot action rather than per provider, matching #95's outcome rule:

1. **[#112](https://github.com/postdot/postdot/issues/112) Edit published posts on supporting platforms:** Add a per-channel "Edit on {platform}" fenced external effect for Mastodon (`PUT /api/v1/statuses/:id`), LinkedIn (`PARTIAL_UPDATE /rest/posts/{urn}` commentary), Facebook Page (`POST /{post-id}` message), Discord (`PATCH /channels/{id}/messages/{id}`), Telegram (`editMessageText` / `editMessageCaption`), and DEV Community (`PUT /api/articles/{id}`), with Studio/API/MCP/CLI parity and clear explanations where platforms forbid API edits (Bluesky, X, Instagram).
2. **[#113](https://github.com/postdot/postdot/issues/113) Expand provider post and account analytics:** Add Mastodon account counters (`GET /api/v1/accounts/verify_credentials`), Facebook Page post and page insights (`read_insights`), and Instagram media and account insights (`instagram_business_manage_insights`) first; follow with opt-in / manual-refresh X metrics (`public_metrics`, `non_public_metrics`, `organic_metrics`) and LinkedIn organization/member statistics where Community Management API is approved.
3. **[#114](https://github.com/postdot/postdot/issues/114) Expand comment reading, replies, and first comments (with MCP and CLI parity):** First add MCP and CLI parity for existing Bluesky and Mastodon comment reading and replying; then extend `ProviderEngagement` and `comments-readers.ts` to Facebook Page, Instagram, DEV Community (read-only), X (replies/first comment + opt-in read), and LinkedIn (where Community Management API is approved).
4. **[#115](https://github.com/postdot/postdot/issues/115) Support native quote posts on Bluesky, X, Mastodon 4.5+, and LinkedIn:** Add a quote-target reference to the composer and channel profiles for Bluesky (`app.bsky.embed.record`), X (`quote_tweet_id`), Mastodon 4.5+ (`quoted_status_id` with instance capability check), and LinkedIn (`reshareContext`), using existing write scopes.
5. **[#116](https://github.com/postdot/postdot/issues/116) Pin and unpin published posts on supporting platforms:** Add a fenced per-channel pin/unpin action for Mastodon (`/pin`, `/unpin`), Bluesky (`app.bsky.actor.profile` `pinnedPost`), Discord (`PUT`/`DELETE .../pins/{id}`), and Telegram (`pinChatMessage` / `unpinChatMessage`), with Studio/API/MCP/CLI parity and scope/permission checks.
6. **[#117](https://github.com/postdot/postdot/issues/117) Support repost/boost and like/react actions from Postdot:** Add opt-in per-channel engagement actions (boost/repost and like/react) for Mastodon, Bluesky, X, Discord, Telegram, and LinkedIn (where approved), behind explicit scope checks and confirmation rules.
