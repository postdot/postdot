import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { createAuth } from '@postdot/auth'
import {
    closeDatabase,
    createAccessStore,
    createDatabase,
    createInstallationBackupStore,
    defaultMigrationsFolder,
    runMigrations,
    type PostdotDatabase,
} from '@postdot/db'
import { createLocalMediaStore } from '@postdot/media'

import { createApp } from '../../app'
import { createPublisherRuntime } from '../publishers/runtime'
import { performBackupJob } from './jobs'
import { createBackupService } from './service'
import { uploadChunkBytes } from './uploads'

const baseURL = 'http://localhost:3000'
const password = 'correct-horse-battery-staple'
const path = '/api/settings/backups'

let directory: string
let database: PostdotDatabase
let app: ReturnType<typeof createApp>
let service: ReturnType<typeof createBackupService>
let stopped: string[]

beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'postdot-backup-routes-'))
    const databaseFilename = join(directory, 'postdot.sqlite')
    database = createDatabase(databaseFilename)
    await runMigrations(database)
    stopped = []
    service = createBackupService({
        databaseFilename,
        mediaInBucket: false,
        store: createInstallationBackupStore(database),
        readDisk: async () => ({ freeBytes: 500e9, totalBytes: 1_000e9 }),
        stopServer: reason => stopped.push(reason),
        runJob: (job, onProgress) =>
            performBackupJob(
                job,
                {
                    databaseFilename,
                    mediaStore: createLocalMediaStore({
                        storeId: 'local-default',
                        rootDirectory: join(directory, 'media'),
                        maxObjectBytes: 1_000_000,
                    }),
                    mediaInBucket: false,
                    migrationsDirectory: defaultMigrationsFolder,
                    secretKeys: () => undefined,
                    postdotVersion: '0.13.0',
                },
                onProgress
            ),
    })
    const access = createAccessStore(database)
    app = createApp({
        auth: createAuth(database, {
            baseURL,
            secret: 'postdot-backup-routes-test-secret-32-characters',
            access,
        }),
        access,
        database,
        publisher: createPublisherRuntime(database, {
            apiOrigin: baseURL,
            webOrigin: baseURL,
            publisherEncryptionKey: new Uint8Array(32).fill(9),
            publisherEncryptionKeyId: 'v1',
        }),
        backups: { service, address: 'postdot.example.com' },
    })
})
afterEach(async () => {
    await service.settled()
    closeDatabase(database)
    await rm(directory, { recursive: true, force: true })
})

async function enter(kind: 'sign-up' | 'sign-in', email: string): Promise<string> {
    const response = await app.handle(
        new Request(`${baseURL}/api/auth/${kind}/email`, {
            method: 'POST',
            headers: { 'content-type': 'application/json', origin: baseURL },
            body: JSON.stringify({ email, name: 'Ada', password }),
        })
    )
    expect(response.status).toBe(200)
    return response.headers
        .getSetCookie()
        .map(cookie => cookie.split(';', 1)[0])
        .join('; ')
}

async function call(cookie: string, method: string, url: string, body?: object | Uint8Array) {
    const response = await app.handle(
        new Request(`${baseURL}${url}`, {
            method,
            headers: {
                cookie,
                origin: baseURL,
                ...(body === undefined || body instanceof Uint8Array
                    ? {}
                    : { 'content-type': 'application/json' }),
            },
            ...(body === undefined
                ? {}
                : { body: body instanceof Uint8Array ? body.slice() : JSON.stringify(body) }),
        })
    )
    const text = response.headers.get('content-type')?.includes('json')
    return {
        status: response.status,
        body: (text ? await response.json() : null) as any,
        bytes: text ? null : await response.bytes(),
        headers: response.headers,
    }
}

async function madeBackup(cookie: string): Promise<{ name: string; size: number }> {
    expect((await call(cookie, 'POST', path)).status).toBe(202)
    await service.settled()
    const { body } = await call(cookie, 'GET', path)
    expect(body).toMatchObject({
        available: true,
        address: 'postdot.example.com',
        confirmation: 'password',
        activity: null,
        failure: null,
    })
    return body.backups[0]
}

describe('backups over HTTP', () => {
    it('gives a file to the person who gave their password, once, in their session', async () => {
        const cookie = await enter('sign-up', 'ada@example.com')
        const made = await madeBackup(cookie)
        const ask = (given?: string) =>
            call(cookie, 'POST', `${path}/${made.name}/download`, { password: given })
        expect(await ask()).toMatchObject({
            status: 403,
            body: { error: { code: 'wrong_password' } },
        })
        expect(await ask('not this')).toMatchObject({ status: 403 })
        const asked = await ask(password)
        expect(asked.status).toBe(201)

        const elsewhere = await enter('sign-in', 'ada@example.com')
        expect((await call(elsewhere, 'GET', asked.body.url)).status).toBe(404)
        const file = await call(cookie, 'GET', asked.body.url)
        expect(file.headers.get('content-disposition')).toContain(made.name)
        expect(file.bytes!.byteLength).toBe(made.size)
        expect((await call(cookie, 'GET', asked.body.url)).status).toBe(404)
        expect((await call(cookie, 'GET', `${path}/history`)).body.events[0]).toMatchObject({
            action: 'backup.downloaded',
            by: 'Ada',
        })
        // A password cannot be guessed here either.
        for (let attempt = 0; attempt < 5; attempt += 1) await ask('guess')
        expect((await ask(password)).body.error.code).toBe('too_many_attempts')
    }, 20_000)

    it('asks somebody without a password to have just signed in', async () => {
        const cookie = await enter('sign-up', 'ada@example.com')
        const made = await madeBackup(cookie)
        database.$client.run('update account set provider_id = ?', ['sso'])
        expect((await call(cookie, 'GET', path)).body.confirmation).toBe('recent_sign_in')
        const ask = () => call(cookie, 'POST', `${path}/${made.name}/download`, {})
        expect((await ask()).status).toBe(201)
        database.$client.run('update session set created_at = ?', [Date.now() - 11 * 60_000])
        expect((await ask()).body.error.code).toBe('sign_in_again')
    }, 20_000)

    it('receives a backup in pieces and refuses anything else at the first one', async () => {
        const cookie = await enter('sign-up', 'ada@example.com')
        const made = await madeBackup(cookie)
        const bytes = await Bun.file(join(directory, 'backups', made.name)).bytes()
        const begin = async (size: number) =>
            (await call(cookie, 'POST', `${path}/uploads`, { size })).body as { id: string }
        const send = (id: string, offset: number, piece: Uint8Array) =>
            call(cookie, 'PUT', `${path}/uploads/${id}?offset=${offset}`, piece)

        const { id } = await begin(bytes.byteLength)
        const half = 1_000_000
        expect((await send(id, 0, bytes.slice(0, half))).body).toEqual({
            receivedBytes: half,
            name: null,
        })
        // The answer was lost and the page sends the same piece again.
        expect((await send(id, 0, bytes.slice(0, half))).body.receivedBytes).toBe(half)
        const last = await send(id, half, bytes.slice(half))
        expect(last.body.name).toMatch(/-uploaded\.tar$/)
        const { body } = await call(cookie, 'GET', path)
        expect(body.backups).toHaveLength(2)
        expect(
            body.backups.find((backup: { name: string }) => backup.name === last.body.name)
        ).toMatchObject({ uploaded: true, size: bytes.byteLength })

        const picture = await begin(2_000)
        const refused = await send(picture.id, 0, new Uint8Array(1_000).fill(7))
        expect(refused).toMatchObject({ status: 409, body: { error: { code: 'not_a_backup' } } })
        const tooMuch = await begin(1_000)
        expect((await send(tooMuch.id, 0, bytes.slice(0, 2_000))).status).toBe(409)
        const large = await begin(uploadChunkBytes * 2)
        expect((await send(large.id, 0, new Uint8Array(uploadChunkBytes + 1))).status).toBe(413)
        expect((await call(cookie, 'GET', path)).body.backups).toHaveLength(2)
    }, 20_000)

    it('restores only for a person who read the check, typed the address and the password', async () => {
        const cookie = await enter('sign-up', 'ada@example.com')
        const made = await madeBackup(cookie)
        const restore = (body: object) => call(cookie, 'POST', `${path}/restore`, body)
        const right = { address: 'Postdot.Example.com', password }
        expect((await restore({ checkId: 'unknown', ...right })).body.error.code).toBe('expired')

        expect((await call(cookie, 'POST', `${path}/${made.name}/check`)).status).toBe(202)
        await service.settled()
        const { check } = (await call(cookie, 'GET', path)).body
        expect(check).toMatchObject({ name: made.name, problem: null, accounts: 'kept' })
        const checkId = check.id
        expect((await restore({ checkId, ...right, address: 'other.example' })).status).toBe(409)
        expect((await restore({ checkId, ...right, password: 'no' })).status).toBe(403)
        expect(stopped).toEqual([])

        expect(await restore({ checkId, ...right })).toMatchObject({
            status: 202,
            body: { kind: 'restore', step: 'saving' },
        })
        // Whatever somebody writes from now on would be lost, so it is refused.
        expect(await call(cookie, 'POST', '/api/projects', { name: 'Late' })).toMatchObject({
            status: 503,
            body: { error: { code: 'restoring' } },
        })
        await service.settled()
        expect(stopped).toHaveLength(1)
        await service.concludeRestore()
    }, 20_000)

    it('is closed to people who do not administer the installation', async () => {
        const admin = await enter('sign-up', 'ada@example.com')
        database.$client.run("update instance_memberships set role = 'member'")
        database.$client.run('update "user" set role = null')
        for (const [method, url, body] of [
            ['GET', path],
            ['POST', path],
            ['GET', `${path}/history`],
            ['DELETE', `${path}/postdot-1.tar`],
            ['POST', `${path}/postdot-1.tar/check`],
            ['POST', `${path}/postdot-1.tar/download`, {}],
            ['POST', `${path}/uploads`, { size: 1 }],
            ['DELETE', `${path}/bucket`],
        ] as const)
            expect({ url, status: (await call(admin, method, url, body)).status }).toEqual({
                url,
                status: 403,
            })
    }, 20_000)
})
