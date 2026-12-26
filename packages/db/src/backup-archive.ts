import type { Database } from 'bun:sqlite'
import { createHash, randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { chmod, mkdir, open, rename, rm, stat, type FileHandle } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'

import type { MediaObjectRead, MediaStore } from '@postdot/media'

import {
    acquireMediaBackupFence,
    assertHealthy,
    assertManifestMatchesDatabase,
    assertPostdotDatabase,
    backupDatabase,
    clearMediaBackupFenceFromSnapshot,
    hashStream,
    openReadOnlyDatabase,
    prepareDatabaseReplacement,
    snapshotAvatars,
    snapshotMediaRepresentations,
    validateFenceLease,
    validateMediaBackupManifest,
    type MediaBackupAvatar,
    type MediaBackupManifest,
    type MediaBackupRepresentation,
} from './backup'
import { closeDatabase, createDatabase } from './client'
import { runMigrations } from './migrations'
import { createRecoveryHold } from './recovery-hold'
import { acquireRuntimeQuiescenceLock } from './runtime-quiescence'
import { loadPortableMigrations } from './sql/migrator'
import { adoptRestoredSecrets, type StoredSecretKeySource } from './stored-secret-rotation'

/**
 * One backup in one file (SPEC-029): a plain tar around the media bundle of `backup.ts`.
 *
 * `postdot.json` comes first and says what the backup holds, so that a list of backups reads a
 * few hundred bytes of each. `manifest.json` comes last, with the checksum of every file, since
 * they are only known once the files went by: the archive is written in one pass and read in
 * one pass. Unpacked with any tar program, it is a bundle `restoreWithMedia` accepts.
 */

const aboutName = 'postdot.json'
const databaseName = 'database.sqlite'
const manifestName = 'manifest.json'
const mediaNamePattern = /^(?:media|avatars)\/[A-Za-z0-9][A-Za-z0-9_-]{0,80}\.bin$/
const blockSize = 512
const maximumAboutBytes = 64 * 1024
const maximumManifestBytes = 256 * 1024 * 1024

export type BackupOrigin = 'automatic' | 'manual' | 'before_restore' | 'command'

export interface BackupAbout {
    readonly format: 1
    readonly createdAt: number
    readonly origin: BackupOrigin
    /** The name of the person who asked for it, when somebody did. */
    readonly madeBy: string | null
    readonly postdotVersion: string | null
    /** The last migration of the database, which decides what can read it. */
    readonly migration: string
    /** Which encryption key the secrets need: its identifier and a fingerprint, never the key. */
    readonly key: { readonly id: string; readonly fingerprint: string } | null
    /** `external`: the media live in a bucket of their own, and the backup is the database. */
    readonly media: 'included' | 'external'
    readonly counts: {
        readonly projects: number
        readonly posts: number
        readonly accounts: number
        readonly mediaFiles: number
        /** Files the database knows and the storage had already lost. */
        readonly missingMediaFiles: number
    }
    /** The size of the database and media, before the few bytes the archive adds. */
    readonly contentBytes: number
}

export type BackupArchiveErrorCode =
    /** Not an archive Postdot made, or one that holds something it never puts there. */
    | 'not_a_backup'
    /** It ends before its end: an interrupted copy or download. */
    | 'incomplete'
    /** A checksum differs. */
    | 'damaged'
    /** Made by a newer Postdot than this one. */
    | 'newer_version'
    /** Its media belong to another storage than the one of this server. */
    | 'other_media_storage'

const archiveErrorMessages: Readonly<Record<BackupArchiveErrorCode, string>> = {
    not_a_backup: 'This file is not a Postdot backup.',
    incomplete: 'This backup is incomplete: the file ends too early.',
    damaged: 'This backup is damaged: its content does not match its checksums.',
    newer_version: 'This backup was made by a newer Postdot. Upgrade this server first.',
    other_media_storage:
        'The media of this backup belong to another storage than the one this server uses.',
}

export class BackupArchiveError extends Error {
    readonly code: BackupArchiveErrorCode

    constructor(code: BackupArchiveErrorCode, detail?: string) {
        super(
            detail === undefined
                ? archiveErrorMessages[code]
                : `${archiveErrorMessages[code]} (${detail})`
        )
        this.name = 'BackupArchiveError'
        this.code = code
    }
}

export interface BackupProgress {
    readonly step: 'database' | 'files' | 'checking'
    readonly doneBytes: number
    readonly totalBytes: number
}

export interface CreateBackupArchiveOptions {
    readonly databaseFilename: string
    readonly destinationFilename: string
    /** Absent when the media are kept in a bucket: the archive then holds the database. */
    readonly mediaStore?: MediaStore
    readonly origin: BackupOrigin
    readonly madeBy?: string | null
    readonly postdotVersion?: string | null
    /** Names the fence that protects media meanwhile, for whoever must clear it afterwards. */
    readonly ownerId?: string
    readonly now?: () => number
    readonly fenceLeaseMs?: number
    readonly onProgress?: (progress: BackupProgress) => void
}

export interface CreatedBackupArchive {
    readonly about: BackupAbout
    readonly size: number
    /** Files copied as they are although they differ from what the database remembers. */
    readonly damagedMediaFiles: number
}

type BackupFile = (MediaBackupRepresentation | MediaBackupAvatar) & { readonly size: number }

/** Writes a backup of a database that may be in use. The file appears complete or not at all. */
export async function createBackupArchive(
    options: CreateBackupArchiveOptions
): Promise<CreatedBackupArchive> {
    const databasePath = resolve(options.databaseFilename)
    const destination = resolve(options.destinationFilename)
    const now = options.now ?? Date.now
    const leaseMs = validateFenceLease(options.fenceLeaseMs)
    if (!existsSync(databasePath)) throw new Error(`Database file does not exist: ${databasePath}`)
    if (existsSync(destination)) {
        throw new Error(`Backup destination already exists: ${destination}`)
    }

    await mkdir(dirname(destination), { recursive: true, mode: 0o700 })
    const working = join(dirname(destination), `.${basename(destination)}.${randomUUID()}.partial`)
    const snapshotPath = `${working}.sqlite`
    const ownerId = options.ownerId ?? `backup-${randomUUID()}`
    const fence = acquireMediaBackupFence(databasePath, ownerId, now(), leaseMs)
    let writer: TarWriter | undefined
    try {
        backupDatabase(databasePath, snapshotPath)
        await chmod(snapshotPath, 0o600)
        clearMediaBackupFenceFromSnapshot(snapshotPath)
        fence.refresh(now())

        const snapshot = openReadOnlyDatabase(snapshotPath)
        let files: BackupFile[] = []
        let summary: ReturnType<typeof summarizeDatabase>
        try {
            summary = summarizeDatabase(snapshot)
            if (options.mediaStore !== undefined) {
                files = [
                    ...snapshotMediaRepresentations(snapshot, options.mediaStore.storeId),
                    ...snapshotAvatars(snapshot, options.mediaStore.storeId),
                ]
            }
        } finally {
            snapshot.close()
        }

        // Sizes come from the storage: the database does not know them before a file is
        // inspected, and one lost file must not stop every later backup.
        const store = options.mediaStore
        const measured: BackupFile[] = []
        for (const file of files) {
            const stored = await store!.stat(file.objectKey)
            measured.push(
                stored === null
                    ? { ...file, size: 0, sha256: emptySha256, missing: true }
                    : { ...file, size: stored.size }
            )
        }
        const databaseBytes = (await stat(snapshotPath)).size
        const contentBytes = measured.reduce((total, file) => total + file.size, databaseBytes)
        const missingMediaFiles = measured.filter(file => file.missing).length
        const about: BackupAbout = {
            format: 1,
            createdAt: now(),
            origin: options.origin,
            madeBy: options.madeBy ?? null,
            postdotVersion: options.postdotVersion ?? null,
            migration: summary.migration,
            key: summary.key,
            media: store === undefined ? 'external' : 'included',
            counts: {
                projects: summary.projects,
                posts: summary.posts,
                accounts: summary.accounts,
                mediaFiles: measured.length - missingMediaFiles,
                missingMediaFiles,
            },
            contentBytes,
        }

        let doneBytes = 0
        const progress = (step: BackupProgress['step']) => (bytes: number) => {
            doneBytes += bytes
            options.onProgress?.({ step, doneBytes, totalBytes: contentBytes })
        }
        writer = await TarWriter.create(working, Math.floor(about.createdAt / 1000))
        await writer.addText(aboutName, JSON.stringify(about))
        progress('database')(0)
        const databaseSha256 = await writer.add(
            databaseName,
            databaseBytes,
            Bun.file(snapshotPath).stream(),
            progress('database')
        )
        await rm(snapshotPath, { force: true })

        const copied: BackupFile[] = []
        let damagedMediaFiles = 0
        let refreshedAt = now()
        for (const file of measured) {
            if (now() - refreshedAt >= Math.min(leaseMs / 3, 10_000)) {
                refreshedAt = now()
                fence.refresh(refreshedAt)
            }
            if (file.missing) {
                copied.push(file)
                continue
            }
            const object: MediaObjectRead | null = await store!.open(file.objectKey, {
                maxBytes: store!.maxObjectBytes,
            })
            if (object === null || object.metadata.size !== file.size) {
                throw new Error(`Media object ${file.objectKey} changed during the backup`)
            }
            const sha256 = await writer.add(
                file.relativePath,
                file.size,
                object.stream,
                progress('files')
            )
            if (file.databaseSha256 !== null && file.databaseSha256 !== sha256) {
                damagedMediaFiles += 1
            }
            copied.push({ ...file, sha256 })
        }

        const manifest: MediaBackupManifest = {
            version: 3,
            createdAt: about.createdAt,
            about,
            database: { filename: databaseName, size: databaseBytes, sha256: databaseSha256 },
            representations: copied.flatMap(file => ('avatarId' in file ? [] : [file])),
            avatars: copied.flatMap(file => ('avatarId' in file ? [file] : [])),
        }
        await writer.addText(manifestName, JSON.stringify(manifest))
        const size = await writer.finish()
        fence.refresh(now())
        await rename(working, destination)
        await syncDirectory(dirname(destination))
        return { about, size, damagedMediaFiles }
    } finally {
        await writer?.close()
        await rm(working, { force: true })
        for (const suffix of ['', '-wal', '-shm', '-journal'])
            await rm(`${snapshotPath}${suffix}`, { force: true })
        fence.release()
    }
}

export interface BackupSizeEstimate {
    readonly databaseBytes: number
    readonly mediaBytes: number
}

/** What a backup of this database would weigh, from what the database says of its files. */
export function estimateBackupSize(databaseFilename: string, media: boolean): BackupSizeEstimate {
    const database = openReadOnlyDatabase(resolve(databaseFilename))
    try {
        const pages = database.query<{ page_count: number }, []>('PRAGMA page_count').get()
        const pageSize = database.query<{ page_size: number }, []>('PRAGMA page_size').get()
        return {
            databaseBytes: (pages?.page_count ?? 0) * (pageSize?.page_size ?? 0),
            mediaBytes: media
                ? count(
                      database,
                      `select coalesce(sum(byte_size), 0) as value from media_representations
                       where state in ('stored', 'inspecting', 'ready', 'deletion_requested')`
                  ) +
                  count(
                      database,
                      `select coalesce(sum(byte_size), 0) as value from user_avatars
                       where state in ('ready', 'retired')`
                  )
                : 0,
        }
    } finally {
        database.close()
    }
}

/** What the backup says of itself. Reads its first bytes only, from a disk or from a bucket. */
export async function readBackupAbout(
    source: Blob | ReadableStream<Uint8Array>
): Promise<BackupAbout> {
    const stream = source instanceof Blob ? source.stream() : source
    const reader = new ByteReader(stream)
    try {
        const entry = await readTarHeader(reader)
        if (entry === null || entry.name !== aboutName) throw new BackupArchiveError('not_a_backup')
        return parseAbout(await readTextEntry(reader, entry, maximumAboutBytes))
    } finally {
        await reader.cancel()
    }
}

export interface BackupArchiveEntry {
    readonly name: string
    readonly offset: number
    readonly size: number
    readonly sha256: string
}

export interface VerifiedBackupArchive {
    readonly about: BackupAbout
    readonly manifest: MediaBackupManifest
    /** Where each file of the archive starts, to read one without the others. */
    readonly entries: ReadonlyMap<string, BackupArchiveEntry>
}

/**
 * Reads an archive from one end to the other as hostile input. Only the names Postdot writes
 * are accepted, as plain files, in the order Postdot writes them, and each must match the
 * checksum of the manifest. Nothing is unpacked here, so no name ever becomes a path.
 */
export async function verifyBackupArchive(
    filename: string,
    options: {
        readonly migrationsFolder?: string
        readonly onProgress?: (progress: BackupProgress) => void
    } = {}
): Promise<VerifiedBackupArchive> {
    const file = Bun.file(filename)
    const totalBytes = file.size
    const reader = new ByteReader(file.stream())
    const report = () =>
        options.onProgress?.({ step: 'checking', doneBytes: reader.position, totalBytes })
    try {
        const first = await readTarHeader(reader)
        if (first === null || first.name !== aboutName) throw new BackupArchiveError('not_a_backup')
        const about = parseAbout(await readTextEntry(reader, first, maximumAboutBytes))
        // Said at once, not after reading several gigabytes.
        assertReadableVersion(about, options.migrationsFolder)

        const entries = new Map<string, BackupArchiveEntry>()
        let manifest: MediaBackupManifest | undefined
        while (true) {
            const entry = await readTarHeader(reader)
            if (entry === null) break
            if (manifest !== undefined) {
                throw new BackupArchiveError('not_a_backup', 'a file follows the manifest')
            }
            if (entry.name === manifestName) {
                manifest = parseManifest(await readTextEntry(reader, entry, maximumManifestBytes))
                continue
            }
            const expectsDatabase = entries.size === 0
            if (
                expectsDatabase
                    ? entry.name !== databaseName
                    : !mediaNamePattern.test(entry.name) || entries.has(entry.name)
            ) {
                throw new BackupArchiveError('not_a_backup', 'an unexpected file name')
            }
            const offset = reader.position
            const hash = createHash('sha256')
            await reader.consume(entry.size, chunk => {
                hash.update(chunk)
                report()
            })
            await skipPadding(reader, entry.size)
            entries.set(entry.name, {
                name: entry.name,
                offset,
                size: entry.size,
                sha256: hash.digest('hex'),
            })
        }
        if (manifest === undefined) throw new BackupArchiveError('incomplete')
        if (!(await reader.ended())) {
            throw new BackupArchiveError('not_a_backup', 'data follows the archive')
        }
        report()
        assertEntriesMatchManifest(entries, manifest)
        if (JSON.stringify(manifest.about) !== JSON.stringify(about)) {
            throw new BackupArchiveError('damaged')
        }
        return { about, manifest, entries }
    } finally {
        await reader.cancel()
    }
}

function assertEntriesMatchManifest(
    entries: ReadonlyMap<string, BackupArchiveEntry>,
    manifest: MediaBackupManifest
): void {
    const expected = [
        { name: databaseName, ...manifest.database },
        ...[...manifest.representations, ...(manifest.avatars ?? [])]
            .filter(item => !item.missing)
            .map(item => ({ name: item.relativePath, size: item.size, sha256: item.sha256 })),
    ]
    for (const item of expected) {
        const entry = entries.get(item.name)
        if (entry === undefined) throw new BackupArchiveError('incomplete')
        if (entry.size !== item.size || entry.sha256 !== item.sha256) {
            throw new BackupArchiveError('damaged')
        }
    }
    if (entries.size !== expected.length) {
        throw new BackupArchiveError('not_a_backup', 'a file the manifest does not name')
    }
}

export interface PrepareBackupRestoreOptions {
    readonly archiveFilename: string
    /** The database is unpacked here, on the disk of the database it will replace. */
    readonly stagedDatabaseFilename: string
    readonly mediaStoreId: string
    readonly migrationsFolder?: string
    /** What the unpacked database may take on the disk. */
    readonly maximumDatabaseBytes?: number
    /** The keys of this server; without them the secrets are left as they are. */
    readonly secretKeys?: StoredSecretKeySource
    readonly onProgress?: (progress: BackupProgress) => void
}

export interface PreparedBackupRestore extends VerifiedBackupArchive {
    readonly database: { readonly size: number; readonly sha256: string }
    /** Whether this server can read the accounts and keys the backup holds. */
    readonly secrets: 'kept' | 'lost'
}

/**
 * Does everything a restore can do before anything is replaced: checks the whole archive,
 * unpacks its database, brings it to the schema of this server and closes it. What remains is
 * copying files and one rename.
 */
export async function prepareBackupRestore(
    options: PrepareBackupRestoreOptions
): Promise<PreparedBackupRestore> {
    const staged = resolve(options.stagedDatabaseFilename)
    const verified = await verifyBackupArchive(options.archiveFilename, options)

    const databaseBytes = verified.manifest.database.size
    if (databaseBytes > (options.maximumDatabaseBytes ?? Number.POSITIVE_INFINITY))
        throw Object.assign(new Error('Not enough free space to unpack the database'), {
            code: 'ENOSPC',
        })
    await mkdir(dirname(staged), { recursive: true, mode: 0o700 })
    await removeDatabase(staged)
    try {
        await extractEntry(options.archiveFilename, verified.entries.get(databaseName)!, staged)
        const check = openReadOnlyDatabase(staged)
        try {
            assertHealthy(check, staged)
            assertPostdotDatabase(check, staged)
            assertMediaStorage(check, verified, options.mediaStoreId)
            assertManifestMatchesDatabase(check, verified.manifest, options.mediaStoreId)
        } catch (error) {
            if (error instanceof BackupArchiveError) throw error
            throw new BackupArchiveError('damaged')
        } finally {
            check.close()
        }

        const database = createDatabase(staged)
        let secrets: PreparedBackupRestore['secrets'] = 'kept'
        try {
            const migrated = await runMigrations(database, options.migrationsFolder)
            if (migrated.newer.length > 0) throw new BackupArchiveError('newer_version')
            if (options.secretKeys !== undefined) {
                secrets = await adoptRestoredSecrets(database, options.secretKeys)
            }
            // Everybody signs in again: a session of that day may have been closed since.
            await database.sql.statement('delete from session').run()
            await database.sql.statement('delete from media_backup_fences').run()
            database.$client.run('PRAGMA journal_mode = DELETE')
        } finally {
            closeDatabase(database)
        }
        await syncFile(staged)
        const content = await hashStream(Bun.file(staged).stream())
        return { ...verified, database: content, secrets }
    } catch (error) {
        await removeDatabase(staged)
        throw error
    }
}

function assertReadableVersion(about: BackupAbout, migrationsFolder: string | undefined): void {
    const latest = loadPortableMigrations(migrationsFolder).at(-1)?.id ?? -1
    if (Number(/^\d+/.exec(about.migration)?.[0]) > latest) {
        throw new BackupArchiveError('newer_version')
    }
}

function assertMediaStorage(
    database: Database,
    verified: VerifiedBackupArchive,
    storeId: string
): void {
    const stores = database
        .query<{ storeId: string }, []>(
            `select distinct store_id as storeId from media_representations
             where state in ('stored', 'inspecting', 'ready', 'deletion_requested')`
        )
        .all()
    if (stores.some(store => store.storeId !== storeId)) {
        throw new BackupArchiveError('other_media_storage')
    }
    if (
        [...verified.manifest.representations, ...(verified.manifest.avatars ?? [])].some(
            item => item.storeId !== storeId
        )
    ) {
        throw new BackupArchiveError('other_media_storage')
    }
}

/**
 * Puts the media of an archive back in the storage. Files that are already there are left
 * alone, and none is ever removed, so the present database keeps everything it refers to and
 * this can be interrupted and started again at any point.
 */
export async function restoreArchivedMedia(options: {
    readonly archiveFilename: string
    readonly manifest: MediaBackupManifest
    readonly entries: ReadonlyMap<string, BackupArchiveEntry>
    readonly mediaStore: MediaStore
    readonly onProgress?: (progress: BackupProgress) => void
}): Promise<void> {
    const archive = Bun.file(options.archiveFilename)
    const store = options.mediaStore
    const items = [...options.manifest.representations, ...(options.manifest.avatars ?? [])].filter(
        item => !item.missing
    )
    const totalBytes = items.reduce((total, item) => total + item.size, 0)
    let doneBytes = 0
    for (const item of items) {
        const existing = await store.open(item.objectKey, { maxBytes: store.maxObjectBytes })
        const present = existing === null ? null : await hashStream(existing.stream)
        // A file that differs was cut or damaged since: its name is unique to these bytes.
        if (present === null || present.sha256 !== item.sha256) {
            const entry = options.entries.get(item.relativePath)
            if (entry === undefined) throw new BackupArchiveError('incomplete')
            await store.put(
                item.objectKey,
                archive.slice(entry.offset, entry.offset + entry.size).stream(),
                { expectedSize: item.size, maxBytes: store.maxObjectBytes }
            )
            const written = await store.open(item.objectKey, { maxBytes: store.maxObjectBytes })
            const content = written === null ? null : await hashStream(written.stream)
            if (content?.sha256 !== item.sha256) throw new BackupArchiveError('damaged')
        }
        doneBytes += item.size
        options.onProgress?.({ step: 'files', doneBytes, totalBytes })
    }
}

/**
 * Replaces an offline database and its media with the ones of an archive, as `postdot restore`
 * does. The database is the last thing to change, by one rename; deliveries start on hold.
 */
export async function restoreBackupArchive(
    options: Omit<PrepareBackupRestoreOptions, 'stagedDatabaseFilename' | 'mediaStoreId'> & {
        readonly databaseFilename: string
        readonly mediaStore: MediaStore
    }
): Promise<PreparedBackupRestore> {
    const destination = resolve(options.databaseFilename)
    const staged = `${destination}.${randomUUID()}.restore`
    const lock = acquireRuntimeQuiescenceLock(destination, 'restore')
    try {
        const prepared = await prepareBackupRestore({
            ...options,
            stagedDatabaseFilename: staged,
            mediaStoreId: options.mediaStore.storeId,
        })
        await restoreArchivedMedia({ ...options, ...prepared })
        prepareDatabaseReplacement(destination)
        createRecoveryHold(destination, 'restore', true)
        await rename(staged, destination)
        await syncDirectory(dirname(destination))
        return prepared
    } finally {
        await removeDatabase(staged)
        lock.release()
    }
}

/** True for a file that starts like a tar, which tells an archive from a database file. */
export async function looksLikeBackupArchive(filename: string): Promise<boolean> {
    if (!(await stat(filename)).isFile()) return false
    const head = new Uint8Array(await Bun.file(filename).slice(0, blockSize).arrayBuffer())
    return head.length === blockSize && decode(head.subarray(257, 262)) === 'ustar'
}

function summarizeDatabase(database: Database) {
    const migration = database
        .query<{ id: number; name: string }, []>(
            'select id, name from postdot_migrations order by id desc limit 1'
        )
        .get()
    if (migration === null) throw new Error('The database has no migration history')
    return {
        migration: `${String(migration.id).padStart(4, '0')}_${migration.name}`,
        key: database
            .query<{ id: string; fingerprint: string }, []>(
                `select key_id as id, key_digest as fingerprint
                 from installation_secret_key where id = 'default'`
            )
            .get(),
        projects: count(database, 'select count(*) as value from projects'),
        posts: count(database, 'select count(*) as value from posts where deleted_at is null'),
        accounts: count(
            database,
            "select count(*) as value from publisher_credentials where state = 'active'"
        ),
    }
}

function count(database: Database, sql: string): number {
    return Number(database.query<{ value: number }, []>(sql).get()?.value ?? 0)
}

function parseAbout(text: string): BackupAbout {
    let value: unknown
    try {
        value = JSON.parse(text)
    } catch {
        throw new BackupArchiveError('not_a_backup')
    }
    if (typeof value !== 'object' || value === null) throw new BackupArchiveError('not_a_backup')
    const about = value as Partial<BackupAbout>
    if (typeof about.format === 'number' && about.format > 1) {
        throw new BackupArchiveError('newer_version')
    }
    const counts = about.counts as Partial<BackupAbout['counts']> | undefined
    const whole = (item: unknown) => Number.isSafeInteger(item) && Number(item) >= 0
    const text80 = (item: unknown) => typeof item === 'string' && item.length <= 200
    if (
        about.format !== 1 ||
        !whole(about.createdAt) ||
        !whole(about.contentBytes) ||
        !['automatic', 'manual', 'before_restore', 'command'].includes(String(about.origin)) ||
        !(about.madeBy === null || text80(about.madeBy)) ||
        !(about.postdotVersion === null || text80(about.postdotVersion)) ||
        !text80(about.migration) ||
        !/^\d{4}_/.test(about.migration!) ||
        !['included', 'external'].includes(String(about.media)) ||
        !(
            about.key === null ||
            (typeof about.key === 'object' &&
                text80(about.key.id) &&
                /^[a-f0-9]{64}$/.test(String(about.key.fingerprint)))
        ) ||
        typeof counts !== 'object' ||
        counts === null ||
        ![
            counts.projects,
            counts.posts,
            counts.accounts,
            counts.mediaFiles,
            counts.missingMediaFiles,
        ].every(whole)
    ) {
        throw new BackupArchiveError('not_a_backup')
    }
    return about as BackupAbout
}

function parseManifest(text: string): MediaBackupManifest {
    let manifest: MediaBackupManifest
    try {
        manifest = validateMediaBackupManifest(JSON.parse(text))
    } catch {
        throw new BackupArchiveError('damaged')
    }
    if (manifest.version !== 3) throw new BackupArchiveError('not_a_backup')
    return manifest
}

async function extractEntry(archive: string, entry: BackupArchiveEntry, destination: string) {
    const handle = await open(destination, 'wx', 0o600)
    try {
        const content = Bun.file(archive)
            .slice(entry.offset, entry.offset + entry.size)
            .stream()
        for await (const chunk of content) await writeAll(handle, chunk)
        await handle.sync()
    } finally {
        await handle.close()
    }
}

/** Removes a database file that nothing has open, with whatever SQLite left beside it. */
export async function removeDatabase(filename: string): Promise<void> {
    for (const suffix of ['', '-wal', '-shm', '-journal'])
        await rm(`${filename}${suffix}`, { force: true })
}

async function syncFile(filename: string): Promise<void> {
    const handle = await open(filename, 'r+')
    try {
        await handle.sync()
    } finally {
        await handle.close()
    }
}

export async function syncDirectory(directory: string): Promise<void> {
    const handle = await open(directory, 'r')
    try {
        await handle.sync()
    } finally {
        await handle.close()
    }
}

async function writeAll(handle: FileHandle, bytes: Uint8Array): Promise<void> {
    let offset = 0
    while (offset < bytes.byteLength) {
        const { bytesWritten } = await handle.write(bytes, offset)
        offset += bytesWritten
    }
}

// --- tar ------------------------------------------------------------------------------------

const encoder = new TextEncoder()
const emptySha256 = createHash('sha256').digest('hex')

function decode(bytes: Uint8Array): string {
    return new TextDecoder().decode(bytes)
}

class TarWriter {
    readonly #handle: FileHandle
    readonly #modifiedAt: number
    #open = true
    #size = 0

    private constructor(handle: FileHandle, modifiedAt: number) {
        this.#handle = handle
        this.#modifiedAt = modifiedAt
    }

    static async create(filename: string, modifiedAt: number): Promise<TarWriter> {
        return new TarWriter(await open(filename, 'wx', 0o600), modifiedAt)
    }

    async addText(name: string, text: string): Promise<void> {
        const bytes = encoder.encode(text)
        await this.add(name, bytes.byteLength, new Blob([bytes]).stream())
    }

    /** Copies `size` bytes under `name` and answers their checksum. */
    async add(
        name: string,
        size: number,
        source: ReadableStream<Uint8Array>,
        onBytes?: (bytes: number) => void
    ): Promise<string> {
        await this.#write(tarHeader(name, size, this.#modifiedAt))
        const hash = createHash('sha256')
        let written = 0
        for await (const chunk of source) {
            written += chunk.byteLength
            if (written > size) break
            hash.update(chunk)
            await this.#write(chunk)
            onBytes?.(chunk.byteLength)
        }
        if (written !== size) throw new Error(`${name} changed size during the backup`)
        await this.#write(new Uint8Array(paddingOf(size)))
        return hash.digest('hex')
    }

    async finish(): Promise<number> {
        await this.#write(new Uint8Array(blockSize * 2))
        await this.#handle.sync()
        await this.close()
        return this.#size
    }

    async close(): Promise<void> {
        if (!this.#open) return
        this.#open = false
        await this.#handle.close()
    }

    async #write(bytes: Uint8Array): Promise<void> {
        await writeAll(this.#handle, bytes)
        this.#size += bytes.byteLength
    }
}

function paddingOf(size: number): number {
    return (blockSize - (size % blockSize)) % blockSize
}

function tarHeader(name: string, size: number, modifiedAt: number): Uint8Array {
    const header = new Uint8Array(blockSize)
    const nameBytes = encoder.encode(name)
    if (nameBytes.byteLength > 100) throw new Error(`Backup file name is too long: ${name}`)
    const text = (value: string, offset: number) => header.set(encoder.encode(value), offset)
    const octal = (value: number, length: number) =>
        `${value.toString(8).padStart(length - 1, '0')}\0`
    header.set(nameBytes, 0)
    text(octal(0o600, 8), 100)
    text(octal(0, 8), 108)
    text(octal(0, 8), 116)
    if (size < 8 ** 11) text(octal(size, 12), 124)
    else {
        // GNU base-256: eleven octal digits stop at 8 GiB.
        header[124] = 0x80
        let rest = size
        for (let index = 135; index > 124; index -= 1) {
            header[index] = rest % 256
            rest = Math.floor(rest / 256)
        }
    }
    text(octal(modifiedAt, 12), 136)
    text(' '.repeat(8), 148)
    text('0', 156)
    text('ustar\0', 257)
    text('00', 263)
    text(`${tarChecksum(header).toString(8).padStart(6, '0')}\0 `, 148)
    return header
}

function tarChecksum(header: Uint8Array): number {
    let sum = 0
    for (let index = 0; index < blockSize; index += 1)
        sum += index >= 148 && index < 156 ? 0x20 : header[index]!
    return sum
}

/** The next plain file, or null at the end of the archive. Anything else is refused. */
async function readTarHeader(
    reader: ByteReader
): Promise<{ readonly name: string; readonly size: number } | null> {
    const start = reader.position
    const header = await reader.take(blockSize)
    if (header.every(byte => byte === 0)) {
        const second = await reader.take(blockSize)
        if (second.some(byte => byte !== 0)) throw new BackupArchiveError('damaged')
        return null
    }
    const broken = start === 0 ? 'not_a_backup' : 'damaged'
    if (decode(header.subarray(257, 262)) !== 'ustar') throw new BackupArchiveError(broken)
    const checksum = /^([0-7]{6})\0 $/.exec(decode(header.subarray(148, 156)))
    if (checksum === null || Number.parseInt(checksum[1]!, 8) !== tarChecksum(header)) {
        throw new BackupArchiveError(broken)
    }
    // Links, devices, folders and extended headers all have another type than a plain file.
    if (header[156] !== 0x30) throw new BackupArchiveError('not_a_backup', 'not a plain file')
    if (header.subarray(157, 257).some(byte => byte !== 0))
        throw new BackupArchiveError('not_a_backup', 'a link')
    if (header.subarray(345, 500).some(byte => byte !== 0))
        throw new BackupArchiveError('not_a_backup', 'an unexpected file name')
    const end = header.subarray(0, 100).indexOf(0)
    const name = decode(header.subarray(0, end === -1 ? 100 : end))
    if (
        name !== aboutName &&
        name !== databaseName &&
        name !== manifestName &&
        !mediaNamePattern.test(name)
    ) {
        throw new BackupArchiveError('not_a_backup', 'an unexpected file name')
    }
    return { name, size: tarSize(header.subarray(124, 136)) }
}

function tarSize(field: Uint8Array): number {
    let size = 0
    if (field[0] === 0x80) {
        for (const byte of field.subarray(1)) size = size * 256 + byte
    } else {
        const digits = /^([0-7]{11})\0$/.exec(decode(field))
        if (digits === null) throw new BackupArchiveError('damaged')
        size = Number.parseInt(digits[1]!, 8)
    }
    if (!Number.isSafeInteger(size)) throw new BackupArchiveError('damaged')
    return size
}

async function readTextEntry(
    reader: ByteReader,
    entry: { readonly size: number },
    maximumBytes: number
): Promise<string> {
    if (entry.size > maximumBytes) throw new BackupArchiveError('not_a_backup')
    const text = decode(await reader.take(entry.size))
    await skipPadding(reader, entry.size)
    return text
}

async function skipPadding(reader: ByteReader, size: number): Promise<void> {
    const padding = await reader.take(paddingOf(size))
    if (padding.some(byte => byte !== 0)) throw new BackupArchiveError('damaged')
}

/** Reads a stream by exact lengths; a stream that ends early is an incomplete archive. */
class ByteReader {
    readonly #reader: {
        read(): Promise<{ readonly done: boolean; readonly value?: Uint8Array }>
        cancel(): Promise<void>
    }
    #pending: Uint8Array = new Uint8Array(0)
    position = 0

    constructor(stream: ReadableStream<Uint8Array>) {
        this.#reader = stream.getReader()
    }

    async consume(length: number, onChunk: (chunk: Uint8Array) => void): Promise<void> {
        let remaining = length
        while (remaining > 0) {
            if (this.#pending.byteLength === 0 && !(await this.#fill()))
                throw new BackupArchiveError('incomplete')
            const chunk = this.#pending.subarray(0, remaining)
            this.#pending = this.#pending.subarray(chunk.byteLength)
            this.position += chunk.byteLength
            remaining -= chunk.byteLength
            onChunk(chunk)
        }
    }

    async take(length: number): Promise<Uint8Array> {
        const parts: Uint8Array[] = []
        await this.consume(length, chunk => parts.push(chunk.slice()))
        return Buffer.concat(parts)
    }

    async ended(): Promise<boolean> {
        return this.#pending.byteLength === 0 && !(await this.#fill())
    }

    async cancel(): Promise<void> {
        await this.#reader.cancel().catch(() => {})
    }

    async #fill(): Promise<boolean> {
        while (true) {
            const next = await this.#reader.read()
            if (next.done || next.value === undefined) return false
            if (next.value.byteLength === 0) continue
            this.#pending = next.value
            return true
        }
    }
}
