# SPEC-030: Bringing past posts

- Status: accepted (owner, 2026-12-23, lot "Past posts" of [SPEC-025](SPEC-025-release-0-13.md));
  this shape is proposed and waits for the owner's eye
- Related: ADR-107 (removal on a network), provider analytics, comments, SPEC-028 (links page)

## Why

Postdot starts empty for somebody who has published for years. The calendar has no past, "best
time" has nothing to learn from, comments on yesterday's post never arrive, the assistant does not
know how this person writes, and the page of links has nothing to show. Their accounts know all of
it.

## What an imported post is

A post like the others: a `post`, one `publication` per channel, already `published`, with its
address, its network identifier and its true date. One new fact, `imported_at`, says where it
comes from. So the calendar, search, performance, comments, tags, the links page and the assistant
work on it without knowing.

What differs, everywhere:

- It never happened _in_ Postdot. No notification, no webhook, no automation, no activity line per
  post: one line says that an import brought 214 posts.
- It asks for nothing. It cannot appear in Attention, be retried, or count in the numbers of what
  Postdot delivered.
- Its text is what the network returned. Nobody checks it against today's limits.
- Editing, removing or pinning it on the network follows the rules of the network, as for a post
  published from here, when the connection allows it.

## Which networks

Those that let an account read its own posts without paying, through the connection it already has:
Bluesky, Mastodon, Misskey, Pixelfed, Threads, Instagram, Facebook Pages, YouTube, DEV.to,
Hashnode, Ghost, WordPress, Reddit, Lemmy.

- **Reddit** connections keep a token whose permissions Postdot does not know. The button is there;
  a token without `history` is refused by Reddit, and the import says so. A channel is one
  subreddit, or one Lemmy community, so only what was sent there comes.
- **Threads** gives the replies of an author to themselves through another permission
  (`threads_read_replies`). Postdot does not ask for it, so a thread comes with its first message.

- **X** bills each post that is read. Postdot does not spend somebody's money by default: the
  button is there, says so, and gives the largest number of posts it will read before it starts.
  The switch an administrator already has for billed reads rules here too: while it is off, the
  button says where to turn it on.
- **LinkedIn** and **TikTok** only when the present authorization already includes reading. Postdot
  does not ask for a wider one for this.
- **Medium, Telegram, Discord, Slack, Matrix, Nostr, Micropub**: nothing reliable to read. They say
  why instead of showing a button that fails.

One contract, `history`, beside `comments` and `analytics` in each provider: a page of posts from
newest to oldest, a cursor, and the same errors as the others. Adding a network is one file.

## Doing it

**Channel menu, "Bring past posts".** Also offered once, quietly, when an account has just been
connected.

1. How far back: 3 months (proposed), a year, or everything up to 1,000 posts.
2. Whether pictures are copied: yes by default, the first four of a post, reduced to 2,048 px.
   Videos stay on the network with their cover. The page says how much room it can take.
3. It runs on the server. Studio shows a count that grows; closing the page changes nothing. It
   can be stopped: what arrived stays.

Bounds: one import per channel and two per installation at once, one page at a time, the pause the
network asks for is respected, and a second run continues instead of starting again.

**What is left out:** replies to others, reposts, and quotes without words of their own. A thread
by the same author is one post with its replies.

**Never twice.** A channel holds a network identifier once, whether the post was published from
Postdot or imported. Running it again adds only what is new. The database guarantees it for
imported posts; a post being published at that moment, or whose answer was lost, is recognized by
its words.

**News only.** Comments written before the import are not news: reading them later wakes no
automation.

**The same post on several networks.** When another channel brings, within two days, a post whose
text is the same once addresses, tags at the end, spaces and case are set aside, it joins the
first as one more publication. Never on resemblance: two posts too many are better than two
strangers in one.

**Statistics.** The counts that arrive with the posts are recorded as a first reading, dated from
the import. The usual collection then follows the recent ones; the old ones are not asked again
unless somebody opens them.

## Undoing it

"Remove imported posts" on the same menu takes away the posts of that import that nobody has
touched in Postdot since, and says how many it keeps. Nothing is ever removed from the network.
The two sentences stand next to each other, because the confusion would be terrible. The copied
pictures that no post uses any more go to the trash of the library. It takes the posts for good,
so an API key needs the permission to delete posts permanently.

## Privacy

- A post that is not public is brought with its visibility, and the links page and share pages
  apply their own rules to it (SPEC-028). Who can read it is kept beside the publication, not only
  in the fields of the channel, because several networks say it in ways no channel has a field for:
  a Facebook audience, a Ghost post for members, a WordPress password, a Bluesky account that asks
  not to be shown to visitors.
- The reports a client receives count what Postdot delivered, so imported posts are not in them.
- Direct messages are never read.
- Everybody who reads the project reads the imported posts. The dialog says so.

## Everywhere

API, CLI, MCP and the phone start, follow, stop and undo an import. The server owns every rule
above.

## Done when

- A Mastodon and a Bluesky account of a test server are imported, twice, with a post in common, a
  thread, a repost, a picture and a followers-only post, and each lands where this page says.
- No notification, webhook or automation leaves during it; a test proves it for each of the three.
- The network failing in the middle, the server restarting, and the authorization being revoked
  leave a state that the next run finishes.
- An import of 1,000 posts keeps Studio and publishing responsive on SQLite.
