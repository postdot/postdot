import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
    closeDatabase,
    createBackupArchive,
    createDatabase,
    readBackupAbout,
    runMigrations,
} from '@postdot/db'

import { createBackupBucket, isSamePlace } from './bucket'
import { startTestBucket } from './test-bucket'

let directory: string
let remote: ReturnType<typeof startTestBucket>
beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'postdot-backup-bucket-'))
    remote = startTestBucket({ bucket: 'copies', accessKeyId: 'KEY' })
})
afterEach(async () => {
    await remote.stop()
    await rm(directory, { recursive: true, force: true })
})

const settings = (changes = {}) => ({
    endpoint: remote.endpoint,
    region: '',
    bucket: 'copies',
    prefix: 'postdot/one',
    accessKeyId: 'KEY',
    secretAccessKey: 'secret',
    ...changes,
})

describe('the bucket that receives the copies', () => {
    it('keeps a large backup whole, describes it without fetching it and gives it back', async () => {
        const databaseFilename = join(directory, 'postdot.sqlite')
        const database = createDatabase(databaseFilename)
        await runMigrations(database)
        // More than one part of an upload.
        database.$client.run('create table filler (bytes blob)')
        for (let index = 0; index < 5; index += 1)
            database.$client.run('insert into filler values (randomblob(4000000))')
        closeDatabase(database)
        const filename = join(directory, 'postdot-1.tar')
        const made = await createBackupArchive({
            databaseFilename,
            destinationFilename: filename,
            origin: 'automatic',
        })

        const bucket = createBackupBucket(settings())
        await bucket.check()
        expect(remote.objects.size).toBe(0)
        let sent = 0
        await bucket.send(filename, 'postdot-1.tar', bytes => (sent += bytes))
        expect(sent).toBe(made.size)
        expect([...remote.objects.keys()]).toEqual(['postdot/one/postdot-1.tar'])
        // Somebody else's files in the same folder are not backups.
        remote.objects.set('postdot/one/notes.txt', {
            bytes: new Uint8Array(3),
            modifiedAt: new Date(),
        })
        expect(await bucket.list()).toEqual([
            {
                name: 'postdot-1.tar',
                size: made.size,
                createdAt: made.about.createdAt,
                about: made.about,
            },
        ])

        const back = join(directory, 'back.tar')
        await bucket.fetch('postdot-1.tar', back, () => {}, new AbortController().signal)
        expect(Bun.file(back).size).toBe(made.size)
        expect(await readBackupAbout(Bun.file(back))).toEqual(made.about)
        expect(
            Bun.SHA256.hash(await Bun.file(back).bytes(), 'hex') ===
                Bun.SHA256.hash(await Bun.file(filename).bytes(), 'hex')
        ).toBe(true)
        await bucket.remove('postdot-1.tar')
        expect(await bucket.list()).toEqual([])
    }, 20_000)

    it('says what is wrong with an address, a bucket or a key', async () => {
        const failure = async (changes: object) =>
            createBackupBucket(settings(changes))
                .check()
                .then(
                    () => 'no failure',
                    (error: { readonly code: string }) => error.code
                )
        expect(await failure({ bucket: 'another' })).toBe('bucket_unknown')
        expect(await failure({ accessKeyId: 'WRONG' })).toBe('wrong_keys')
        expect(await failure({ endpoint: 'http://127.0.0.1:1' })).toBe('unreachable')
    }, 20_000)

    it('leaves nothing behind when the bucket stops answering in the middle', async () => {
        const bucket = createBackupBucket(settings())
        await Bun.write(join(directory, 'a.tar'), 'content')
        remote.breakDown(true)
        await expect(
            bucket.send(join(directory, 'a.tar'), 'a.tar', () => {})
        ).rejects.toBeInstanceOf(Error)
        await expect(
            bucket.fetch('a.tar', join(directory, 'b.tar'), () => {}, new AbortController().signal)
        ).rejects.toBeInstanceOf(Error)
        expect(await readdir(directory)).toEqual(['a.tar'])
    }, 30_000)

    it('knows the folder of the media when it sees it', () => {
        const media = { bucket: 'copies', endpoint: 'https://s3.example.com', prefix: 'media' }
        const same = (changes: object) =>
            isSamePlace(
                {
                    ...settings(),
                    endpoint: 'https://s3.example.com/',
                    prefix: 'media/',
                    ...changes,
                },
                media
            )
        expect(same({})).toBe(true)
        expect(same({ prefix: 'backups' })).toBe(false)
        expect(same({ bucket: 'other' })).toBe(false)
        expect(same({ endpoint: 'https://elsewhere.example.com' })).toBe(false)
    })
})
