# SPEC-029: Backups made and restored from Studio

- Status: accepted (owner, 2026-12-23, lot "First contact" of
  [SPEC-025](SPEC-025-release-0-13.md))
- Related: `packages/db/src/backup.ts`, `packages/db/src/recovery-hold.ts`,
  [operations](<../../apps/docs/content/docs/(self-hosting)/(operations)/operations.mdx>)

## Why

A backup exists today as a command, a private bucket and an Age key. Few people who install
Postdot on a small server ever run it. The first release that asks for no terminal must also be
the first one where nobody loses their posts.

The server already knows how to copy a running SQLite database with its media, check every file,
and hold deliveries after a restore. Studio only has to offer it.

## What it does

**Settings, Backups**, for installation administrators.

1. **Automatic**, on by default for a new installation and off for one that exists until somebody
   turns it on: every day at a quiet hour, the last 7, 14 or 30 are kept. The hour is read in the
   time zone of the person who saved it, and a server that sleeps at that hour makes the backup
   when it wakes up. The rule removes automatic backups only: one that a person asked for, one
   made before a restore and one that was uploaded stay until somebody deletes them. A failure
   is an item of the overview and a notification to each administrator, once until a backup
   works again, and the page says since when nothing was saved.
2. **Back up now.** Progress, then the backup in the list: when, how large, made by whom or
   automatic, which version of Postdot.
3. **Download** one file, `postdot-2026-12-25-0412.tar`. It streams; nothing is held in memory or
   written twice.
4. **Restore**, from the list or from a file that is uploaded.
5. **Delete**, with undo only by not doing it: it asks.

Backups are kept beside the data, in `backups/`. The page says plainly that a disk that dies takes
them along, and offers what protects from it: download, or a bucket.

**A bucket** (S3 or compatible, chosen on the same page): each backup is also sent there, and kept
there by the same rule. The keys are encrypted like the other secrets, checked by writing and
reading a small object before they are saved. It never uses the bucket that holds the media unless
the prefix differs. A failed copy leaves the backup on the server and counts as a failure; it is not
sent again, since the next backup holds everything. Backups found only in the bucket are listed too,
so that a new server with the same bucket can restore them after a disk died.

## What a backup holds

The database and the media, and never the encryption key. The page explains it once, where it
matters: without `POSTDOT_PUBLISHER_ENCRYPTION_KEY`, a restored Postdot has the posts but asks to
connect the accounts again. The manifest names the identifier of the key and a fingerprint
of it, never the key: every installation calls its first key `v1`, so the identifier alone would
say nothing. A restore says before it starts whether the accounts will still be connected. When
they will not, their secrets are replaced by unusable ones before the server starts, because a
server refuses to start on secrets that another key wrote.

A media file the storage had already lost is counted in the backup and does not stop it.
Otherwise one lost picture would end every later backup.

The file is a plain tar: `postdot.json` first, which describes the backup in a few hundred bytes,
then the database, the media, and `manifest.json` with every checksum. Unpacked by hand, it is the
folder `postdot restore --media` accepts.

With media on S3, the backup holds the database only, and says so. Assistant transcripts are files in
a folder of their own and are not in it; the guide says how to copy them.

## Restoring

It replaces everything, for everybody. So:

1. The file is checked completely while Postdot still runs: format, every checksum, a version this
   server can read (its migrations are the same or older), enough room on the disk. Its database is
   unpacked beside the present one and brought to the schema of this server at once, so what can
   fail fails before anything stops.
2. The page says what will happen: the date of the backup, how many posts and accounts it holds,
   what was done since and will be lost, whether the accounts stay connected. The administrator
   types the address of the installation, which has no other name, and gives their password again.
   Somebody who signs in without a password has signed in during the last ten minutes instead.
3. The present state is backed up first, always, under "before a restore".
4. Postdot writes what it is about to do in a file beside the database and stops. From step 3 on, a
   change made in any open page is refused with a sentence that says why, since it would be lost. The process that starts next reads that file **before** it opens the database, restores,
   removes the file, and starts with deliveries on hold, as the command does.
5. Studio waits for the server to answer, asks to sign in again, and opens the recovery page that
   exists, where deliveries are resumed after a look.

The replacement is one rename, and the present database keeps a second name beside it until the
server has started on the restored one. If the restore fails, or if the server dies three times on
the restored database, that file takes its place back, and the page says so. This is safer than
restoring the backup of step 3, which stays for people: nothing has to be copied. Media are only ever
added, so the present database always finds its own. A crash at any moment leads to one state or the
other, never to half of each: the file of step 4 says how far it went.

A server killed while it stops leaves its runtime marker, which stops every later start until
somebody removes it ([ADR-068](../decisions/ADR-068-runtime-quiescence-sidecar-lock.md)). Nobody is
there to do that during a restore. The process that asks for it, and the one that does it, also hold
a lock that the system releases when they end, and their marker's token is in the file of step 4. The
next start removes that marker, and no other, when the lock is free.

While media are copied back, the port answers that a restore is running and how far it is.

Nothing restarts a server that is not supervised. The page knows whether it will come back
(container with a restart rule, systemd) or says which command to type.

## Limits

- SQLite. With PostgreSQL the page says that the database has its own tools, links the guide, and
  offers nothing that would only look like a backup.
- One backup or restore at a time, never during an upgrade or a transfer. Several servers need
  PostgreSQL, so with SQLite the one server is always the leader.
- The work runs in a process of its own, with a low priority: copying a database holds a thread,
  and the server has one.
- A backup, upload or restore is refused when free space cannot cover the work plus a reserve,
  and reports the size it needs:
  - Work estimate: for a backup, twice the SQLite database size (the live snapshot plus its copy
    in the archive) plus local media when included; for an upload or bucket fetch, the archive
    size; for staging a restore, the unpacked database plus the safety backup and any missing
    media.
  - Reserve: `1 GiB` on disks of `10 GiB` or more (matching the diagnostics low-disk warning
    threshold so a backup never pushes a healthy installation into warning, while leaving room for
    SQLite WAL growth, logs and tar framing without blocking large disks that have tens of
    gigabytes free). On smaller disks whose total size is known, `10%` of the disk down to a
    `64 MiB` floor so small volumes can still back up while keeping room for SQLite WAL writes.
    When the disk's total size cannot be determined (`0` or invalid), the full `1 GiB` reserve
    applies; when free space cannot be read, the operation is refused.

## Security

- Administrators only. Downloading, restoring, and changing the bucket ask for the password again,
  since the file holds every account and message.
- A download address is single-use, lasts a minute, and is bound to the session.
- An uploaded file is read as hostile: size limit, no path that leaves its folder, no link, no
  device, no name outside the manifest, no decompression.
- API keys can list, create, schedule and delete backups with the installation capability that
  exists (`instance:admin`). Downloading, uploading, the bucket and restoring stay with a person
  signed in, and with the command.
- A file is uploaded in pieces of 8 MB, which pass through the proxies people put in front of
  Postdot, and the first one is refused if it is not the start of a backup.
- Every action is in the journal of the installation (`installation_events`). The audit journal
  cannot hold it: each of its facts belongs to one project or one workspace.

## Everywhere else

`postdot backup` and `restore` keep working and read the same file. API, CLI and MCP list, create
and delete. The phone shows the last backup and makes one; restoring from a phone is left out: it
stops the server of everybody, and a file of several gigabytes does not belong on a phone.

## Done when

- A backup made in Studio on one installation is restored in Studio on another, with its posts,
  media and connected accounts.
- Tests kill the process at each step of a restore and find a whole database at the next start.
- A truncated file, a changed byte, a newer version and a file with `../` are refused before
  anything stops.
- The page is used by somebody who has never read the guide.
