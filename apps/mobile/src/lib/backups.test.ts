import { describe, expect, it, mock } from 'bun:test'

import { MobileApiError, parseApiError } from './api'
import {
    backupFacts,
    backupRefusal,
    restoreFacts,
    restorePhase,
    type Backup,
    type RestorePhase,
} from './backups'
import { formatLocaleNumber } from './dates'
import { studioMessage, type Say } from './studio-messages'

mock.module('expo/fetch', () => ({ fetch: globalThis.fetch }))
mock.module('expo-file-system', () => ({
    File: class {},
    Directory: class {},
    Paths: { cache: '' },
    FileMode: { ReadOnly: 'r' },
}))
const { sendPieces } = await import('./backup-files')

const say: Say = (key, params = {}) =>
    studioMessage('en', key, params, value => formatLocaleNumber('en', value))
const working: RestorePhase = { kind: 'working', step: 'saving', doneBytes: 0, totalBytes: 0 }

describe('where a restore is', () => {
    it('waits for a server that is away, and counts from when it left', () => {
        const away = restorePhase(null, 100, working, 5_000)
        expect(away).toEqual({ kind: 'away', since: 5_000 })
        expect(restorePhase({ status: 502, body: null }, 100, away, 9_000)).toEqual(away)
    })
    it('follows the server that puts the backup in place', () => {
        const body = { error: { code: 'restoring' }, progress: { doneBytes: 2, totalBytes: 8 } }
        expect(restorePhase({ status: 503, body }, 100, working, 1)).toEqual({
            kind: 'working',
            step: 'placing',
            doneBytes: 2,
            totalBytes: 8,
        })
    })
    it('is done when nobody knows this session any more, or when the server says so', () => {
        expect(restorePhase({ status: 401, body: {} }, 100, working, 1).kind).toBe('done')
        const body = { activity: null, lastRestore: { at: 200, succeeded: true } }
        expect(restorePhase({ status: 200, body }, 100, working, 1).kind).toBe('done')
    })
    it('failed when everything is as it was, whatever an earlier restore did', () => {
        const body = { activity: null, lastRestore: { at: 50, succeeded: true } }
        expect(restorePhase({ status: 200, body }, 100, working, 1).kind).toBe('failed')
    })
})

describe('sending a backup', () => {
    const quiet = new AbortController().signal
    const at = (receivedBytes: number, name: string | null = null) => ({ receivedBytes, name })

    it('goes on from what the server received, until it names the backup', async () => {
        const asked: number[] = []
        const seen: number[] = []
        const name = await sendPieces(
            offset => {
                asked.push(offset)
                return Promise.resolve(offset === 16 ? at(20, 'b.tar') : at(offset + 8))
            },
            sent => seen.push(sent),
            quiet
        )
        expect([name, asked, seen]).toEqual(['b.tar', [0, 8, 16], [8, 16]])
    })
    it('sends again the piece whose answer was lost', async () => {
        let calls = 0
        const send = () => {
            calls += 1
            return calls === 1 ? Promise.reject(new Error('gone')) : Promise.resolve(at(8, 'b.tar'))
        }
        const wait = () => Promise.resolve()
        expect(await sendPieces(send, () => {}, quiet, wait)).toBe('b.tar')
    })
    it('takes a refusal for an answer', async () => {
        let calls = 0
        const send = () => {
            calls += 1
            return Promise.reject(new MobileApiError(409, 'not_a_backup', ''))
        }
        expect(sendPieces(send, () => {}, quiet)).rejects.toThrow()
        await Promise.resolve()
        expect(calls).toBe(1)
    })
})

it('says how much room the disk lacks, and never the sentence of the server', () => {
    const full = parseApiError(409, {
        error: {
            code: 'disk_full',
            message: 'x',
            neededBytes: 3_000_000_000,
            freeBytes: 2_000_000,
        },
    })
    expect(backupRefusal(full, say, 'en')).toBe('The disk needs 3 GB free, and 2 MB is left.')
    const wrong = new MobileApiError(403, 'wrong_password', 'This is not your password')
    expect(backupRefusal(wrong, say, 'en')).toBe('This is not your password.')
    const bucket = new MobileApiError(409, 'bucket_wrong_keys', '')
    expect(backupRefusal(bucket, say, 'en')).toBe('The bucket refuses these keys.')
})

const contents = {
    origin: 'manual',
    madeBy: 'Mina',
    postdotVersion: '0.13.0',
    counts: { posts: 12, accounts: 2, missingMediaFiles: 0 },
} as const

it('tells who made a backup and where it is kept', () => {
    const backup: Backup = {
        name: 'b.tar',
        size: 2_400_000,
        createdAt: 1,
        onServer: true,
        inBucket: true,
        uploaded: false,
        contents,
    }
    expect(backupFacts(backup, say, 'en')).toEqual([
        'Made by Mina',
        '2.4 MB  Postdot 0.13.0',
        'here and in the bucket',
    ])
    expect(backupFacts({ ...backup, contents: null, inBucket: false }, say, 'en')).toEqual([
        'This file is not a readable backup',
        '2.4 MB',
    ])
})

it('counts what a restore takes away, and leaves out what it does not touch', () => {
    const facts = restoreFacts(
        {
            id: 'c',
            name: 'b.tar',
            checkedAt: 1,
            problem: null,
            createdAt: 1,
            contents,
            accounts: 'lost',
            changes: { postsCreated: 3, postsChanged: 0, postsPublished: 0 },
        },
        say
    )
    expect(facts).toEqual([
        ['Posts in this backup', 12],
        ['Accounts, to connect again', 2],
        ['Posts created since, lost', 3],
    ])
})
