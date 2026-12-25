import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { mkdir, mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { createLocalMediaStore } from '@postdot/media'

import { restoreWithMedia } from './backup'
import {
    createBackupArchive,
    prepareBackupRestore,
    readBackupAbout,
    restoreBackupArchive,
    verifyBackupArchive,
} from './backup-archive'
import { closeDatabase, createDatabase } from './client'
import { createSecretCipher } from './encrypted-secret-crypto'
import { previewFixturePng } from './image-preview-fixture'
import { createInstallationEmailSettingsStore } from './installation-email-settings-store'
import { createMediaAssetStore } from './media-asset-store'
import { runMigrations } from './migrations'
import { createPublisherCredentialCipher } from './publisher-credential-crypto'
import { readRecoveryHold } from './recovery-hold'
import { initializeStoredSecretKey, resolveStoredSecretKey } from './stored-secret-rotation'
import { seedTestWorkspace } from './testing'
import { createWorkspaceActorStore } from './workspace-actor-store'

const key = new Uint8Array(32).fill(7)
const keys = (bytes = key, id = 'v1') => ({ initialKeyId: id, keys: new Map([[id, bytes]]) })
const at = 1_800_000_000_000

let directory: string
beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'postdot-archive-'))
})
afterEach(async () => {
    await rm(directory, { recursive: true, force: true })
})

function installation(name: string) {
    const home = join(directory, name)
    return {
        databaseFilename: join(home, 'postdot.sqlite'),
        mediaDirectory: join(home, 'media'),
        mediaStore: createLocalMediaStore({
            storeId: 'local-default',
            rootDirectory: join(home, 'media'),
            maxObjectBytes: 2_000_000,
        }),
    }
}
type Installation = ReturnType<typeof installation>

/** A server with a project, a picture, a connected account, SMTP settings and a session. */
async function seed(target: Installation, project: string) {
    await mkdir(join(target.databaseFilename, '..'), { recursive: true })
    const database = createDatabase(target.databaseFilename)
    await runMigrations(database)
    const secretKey = await initializeStoredSecretKey(database, keys())
    const workspaceId = await seedTestWorkspace(database)
    const run = (sql: string, ...values: (string | number | Uint8Array)[]) =>
        database.$client.run(sql, values)
    run(
        'insert into projects (id, name, workspace_id, created_at, updated_at) values (?, ?, ?, ?, ?)',
        'project-1',
        project,
        workspaceId,
        at,
        at
    )
    run(
        `insert into actors (id, project_id, kind, subject_id, display_name, created_at, updated_at)
         values ('actor-1', 'project-1', 'human', 'subject-1', 'Operator', ?, ?)`,
        at,
        at
    )
    run(
        `insert into "user" (id, name, email, created_at, updated_at) values ('user-1', 'Ada', 'ada@example.com', ?, ?)`,
        at,
        at
    )
    run(
        `insert into session (id, token, user_id, expires_at, created_at, updated_at)
         values ('session-1', 'token', 'user-1', ?, ?, ?)`,
        at + 1_000,
        at,
        at
    )
    const media = createMediaAssetStore(database, target.mediaStore, { now: () => at })
    const bytes = previewFixturePng(4, 3)
    const reservation = await media.reserveUpload({
        projectId: 'project-1',
        subjectId: 'subject-1',
        originalFilename: 'picture.png',
        expectedSize: bytes.length,
    })
    if (reservation === null) throw new Error('Media reservation was not created')
    const upload = {
        projectId: 'project-1',
        subjectId: 'subject-1',
        intentId: reservation.intent.id,
    }
    await media.upload({ ...upload, source: new Blob([bytes]).stream() })
    expect((await media.finalizeUpload(upload)).kind).toBe('ready')

    const actor = await createWorkspaceActorStore(database).ensureFromProjectActor({
        workspaceId,
        projectActorId: 'actor-1',
    })
    const token = await createPublisherCredentialCipher(secretKey).encrypt(
        { recordId: 'credential-1', providerId: 'mastodon', field: 'access_token' },
        'a-token'
    )
    run(
        `insert into publisher_credentials (id, workspace_id, provider_id, external_account_id,
            scopes, state, connected_by_actor_id, encryption_version, encryption_key_id,
            access_token_ciphertext, access_token_nonce)
         values ('credential-1', ?, 'mastodon', 'account-1', '[]', 'active', ?, 1, 'v1', ?, ?)`,
        workspaceId,
        actor!.id,
        token.ciphertext,
        token.nonce
    )
    await emailSettings(database, secretKey).write('{"host":"smtp.example"}')
    closeDatabase(database)
}

function emailSettings(
    database: ReturnType<typeof createDatabase>,
    secretKey: Awaited<ReturnType<typeof resolveStoredSecretKey>>
) {
    return createInstallationEmailSettingsStore(
        database,
        createSecretCipher({ ...secretKey, domain: 'postdot.installation-email' })
    )
}

async function archive(from: Installation, name = 'postdot-backup.tar') {
    const destinationFilename = join(directory, 'backups', name)
    const created = await createBackupArchive({
        databaseFilename: from.databaseFilename,
        destinationFilename,
        mediaStore: from.mediaStore,
        origin: 'manual',
        madeBy: 'Ada',
        postdotVersion: '0.13.0',
        now: () => at,
    })
    return { ...created, filename: destinationFilename }
}

function mediaObjects(target: Installation) {
    return Array.fromAsync(new Bun.Glob('**/*').scan({ cwd: target.mediaDirectory }))
}

describe('one-file backups', () => {
    it('brings posts, media and accounts to another installation with the same key', async () => {
        const source = installation('source')
        const target = installation('target')
        await seed(source, 'From the source')
        await seed(target, 'Already there')
        await rm(target.mediaDirectory, { recursive: true })

        const made = await archive(source)
        expect(await readdir(join(directory, 'backups'))).toEqual(['postdot-backup.tar'])
        expect(await readBackupAbout(Bun.file(made.filename))).toEqual(made.about)
        expect(made.about).toMatchObject({
            origin: 'manual',
            madeBy: 'Ada',
            postdotVersion: '0.13.0',
            media: 'included',
            counts: { projects: 1, accounts: 1, missingMediaFiles: 0 },
        })

        const restored = await restoreBackupArchive({
            archiveFilename: made.filename,
            databaseFilename: target.databaseFilename,
            mediaStore: target.mediaStore,
            secretKeys: keys(),
        })
        expect(restored.secrets).toBe('kept')
        expect((await mediaObjects(target)).sort()).toEqual((await mediaObjects(source)).sort())
        expect(readRecoveryHold(target.databaseFilename)?.reason).toBe('restore')

        const database = createDatabase(target.databaseFilename)
        try {
            expect(database.$client.query('select name from projects').all()).toEqual([
                { name: 'From the source' },
            ])
            // Everybody signs in again.
            expect(database.$client.query('select id from session').all()).toEqual([])
            const secretKey = await resolveStoredSecretKey(database, keys())
            expect(await emailSettings(database, secretKey).read()).toBe('{"host":"smtp.example"}')
        } finally {
            closeDatabase(database)
        }
    })

    it('asks to connect the accounts again when the server has another key', async () => {
        const source = installation('source')
        await seed(source, 'Another key')
        const made = await archive(source)
        const target = installation('target')
        // The identifier is the same on both servers, as with the default configuration.
        const other = keys(new Uint8Array(32).fill(9))

        const restored = await restoreBackupArchive({
            archiveFilename: made.filename,
            databaseFilename: target.databaseFilename,
            mediaStore: target.mediaStore,
            secretKeys: other,
        })
        expect(restored.secrets).toBe('lost')
        const database = createDatabase(target.databaseFilename)
        try {
            // What the server does when it starts.
            const secretKey = await initializeStoredSecretKey(database, other)
            expect(await emailSettings(database, secretKey).read()).toBeNull()
            expect(database.$client.query('select state from publisher_credentials').all()).toEqual(
                [{ state: 'reconnect_required' }]
            )
            expect(database.$client.query('select name from projects').all()).toEqual([
                { name: 'Another key' },
            ])
        } finally {
            closeDatabase(database)
        }
    })

    it('goes on without a media file the storage already lost, and says so', async () => {
        const source = installation('source')
        await seed(source, 'A lost picture')
        const [lost] = await mediaObjects(source)
        await rm(join(source.mediaDirectory, lost!))
        const made = await archive(source)
        expect(made.about.counts.missingMediaFiles).toBe(1)

        const target = installation('target')
        await restoreBackupArchive({
            archiveFilename: made.filename,
            databaseFilename: target.databaseFilename,
            mediaStore: target.mediaStore,
            secretKeys: keys(),
        })
        expect(await mediaObjects(target)).toHaveLength((await mediaObjects(source)).length)
    })

    it('unpacks with an ordinary tar program into a folder the command restores', async () => {
        const source = installation('source')
        await seed(source, 'Unpacked by hand')
        const made = await archive(source)
        const folder = join(directory, 'unpacked')
        await mkdir(folder)
        const tar = Bun.spawnSync(['tar', '-xf', made.filename, '-C', folder])
        expect(tar.exitCode).toBe(0)

        const target = installation('target')
        await restoreWithMedia({
            sourceDirectory: folder,
            databaseFilename: target.databaseFilename,
            mediaStore: target.mediaStore,
        })
        expect(await mediaObjects(target)).toHaveLength((await mediaObjects(source)).length)
    })

    it('holds the database alone when the media have a bucket of their own', async () => {
        const source = installation('source')
        await seed(source, 'Media elsewhere')
        const filename = join(directory, 'database-only.tar')
        const made = await createBackupArchive({
            databaseFilename: source.databaseFilename,
            destinationFilename: filename,
            origin: 'automatic',
        })
        expect(made.about.media).toBe('external')
        const prepare = (mediaStoreId: string) =>
            prepareBackupRestore({
                archiveFilename: filename,
                stagedDatabaseFilename: join(directory, 'staged.sqlite'),
                mediaStoreId,
                secretKeys: keys(),
            })
        expect((await prepare('local-default')).entries.size).toBe(1)
        await expect(prepare('another-bucket')).rejects.toMatchObject({
            code: 'other_media_storage',
        })
    })
})

describe('a hostile or broken backup file', () => {
    const block = 512

    function sealHeader(bytes: Uint8Array, at: number) {
        const header = bytes.subarray(at, at + block)
        header.fill(0x20, 148, 156)
        const sum = header.reduce((total, byte) => total + byte, 0)
        header.set(new TextEncoder().encode(`${sum.toString(8).padStart(6, '0')}\0 `), 148)
    }

    function headers(bytes: Uint8Array) {
        const found: { name: string; at: number }[] = []
        for (let at = 0; bytes[at] !== 0;) {
            const field = (from: number, to: number) =>
                new TextDecoder().decode(bytes.subarray(at + from, at + to)).replace(/\0.*$/s, '')
            found.push({ name: field(0, 100), at })
            at += block + Math.ceil(Number.parseInt(field(124, 136), 8) / block) * block
        }
        return found
    }

    const rename = (name: string) => (bytes: Uint8Array) => {
        const target = headers(bytes).find(header => header.name.startsWith('media/'))!
        bytes.fill(0, target.at, target.at + 100)
        bytes.set(new TextEncoder().encode(name), target.at)
        sealHeader(bytes, target.at)
        return bytes
    }
    const editAbout = (from: string, to: string) => (bytes: Uint8Array) => {
        const position = Buffer.from(bytes.buffer).indexOf(from)
        bytes.set(new TextEncoder().encode(to), position)
        return bytes
    }

    const cases: Record<string, [(bytes: Uint8Array) => Uint8Array, string]> = {
        'a file cut in the middle': [bytes => bytes.slice(0, bytes.length / 2), 'incomplete'],
        'a file cut after its last entry': [bytes => bytes.slice(0, -2 * block), 'incomplete'],
        'one changed byte in the database': [
            bytes => {
                const at = headers(bytes).find(header => header.name === 'database.sqlite')!.at
                bytes[at + block + 5_000]! ^= 1
                return bytes
            },
            'damaged',
        ],
        'one changed byte in a picture': [
            bytes => {
                const at = headers(bytes).find(header => header.name.startsWith('media/'))!.at
                bytes[at + block + 20]! ^= 1
                return bytes
            },
            'damaged',
        ],
        'a name that climbs out of its folder': [rename('media/../../escape.bin'), 'not_a_backup'],
        'an absolute name': [rename('/etc/cron.d/postdot'), 'not_a_backup'],
        'a name the manifest does not hold': [rename('media/extra.bin'), 'incomplete'],
        'a symbolic link': [
            bytes => {
                const at = headers(bytes).find(header => header.name.startsWith('media/'))!.at
                bytes[at + 156] = '2'.charCodeAt(0)
                sealHeader(bytes, at)
                return bytes
            },
            'not_a_backup',
        ],
        'a device': [
            bytes => {
                const at = headers(bytes).find(header => header.name.startsWith('media/'))!.at
                bytes[at + 156] = '3'.charCodeAt(0)
                sealHeader(bytes, at)
                return bytes
            },
            'not_a_backup',
        ],
        'something appended': [
            bytes => new Uint8Array(Buffer.concat([bytes, Buffer.from('more')])),
            'not_a_backup',
        ],
        'a compressed file': [bytes => Bun.gzipSync(new Uint8Array(bytes)), 'not_a_backup'],
        'a picture': [() => previewFixturePng(40, 30), 'not_a_backup'],
        'nothing at all': [() => new Uint8Array(0), 'incomplete'],
        'a newer database': [editAbout('"migration":"0', '"migration":"9'), 'newer_version'],
        'a newer format': [editAbout('"format":1', '"format":9'), 'newer_version'],
    }

    // One valid archive and one server for every case: none of them may change either.
    let shared: string
    let original: Uint8Array
    beforeAll(async () => {
        shared = directory = await mkdtemp(join(tmpdir(), 'postdot-archive-hostile-'))
        const source = installation('source')
        await seed(source, 'Original')
        original = await Bun.file((await archive(source)).filename).bytes()
        await seed(installation('target'), 'Untouched')
    })
    afterAll(async () => {
        await rm(shared, { recursive: true, force: true })
    })

    for (const [name, [change, code]] of Object.entries(cases)) {
        it(`refuses ${name} and leaves the server as it was`, async () => {
            const broken = join(directory, 'broken.tar')
            await Bun.write(broken, change(original.slice()))
            const home = join(shared, 'target')
            const databaseFilename = join(home, 'postdot.sqlite')
            const before = await Bun.file(databaseFilename).bytes()
            await expect(
                restoreBackupArchive({
                    archiveFilename: broken,
                    databaseFilename,
                    mediaStore: createLocalMediaStore({
                        storeId: 'local-default',
                        rootDirectory: join(home, 'media'),
                        maxObjectBytes: 2_000_000,
                    }),
                    secretKeys: keys(),
                })
            ).rejects.toMatchObject({ code })
            expect(await Bun.file(databaseFilename).bytes()).toEqual(before)
            expect(readRecoveryHold(databaseFilename)).toBeNull()
            expect((await readdir(home)).sort()).toEqual(['media', 'postdot.sqlite'])
        })
    }

    it('accepts the untouched file', async () => {
        const untouched = join(directory, 'untouched.tar')
        await Bun.write(untouched, original)
        expect((await verifyBackupArchive(untouched)).entries.size).toBeGreaterThan(1)
    })
})
