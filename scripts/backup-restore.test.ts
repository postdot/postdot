import { afterEach, beforeEach, expect, test } from 'bun:test'
import { rm } from 'node:fs/promises'
import { join } from 'node:path'

import { createE2ERuntimeResources, type E2ERuntimeResources } from './e2e-runtime'

/**
 * A backup made on one installation and restored on another, over HTTP, with two real servers
 * and a supervisor that starts a server again when it stops, as a container does (SPEC-029).
 */
const entry = join(import.meta.dir, '../apps/api/src/index.ts')
const backups = '/api/settings/backups'
const password = 'correct-horse-battery-staple'

let servers: Installation[]
beforeEach(() => {
    servers = []
})
afterEach(async () => {
    await Promise.all(servers.map(server => server.end()))
})

class Installation {
    readonly resources: E2ERuntimeResources
    readonly #key: string
    #child: ReturnType<typeof Bun.spawn> | undefined
    #cookie = ''
    #ended = false
    log = ''
    exits: number[] = []

    constructor(resources: E2ERuntimeResources, key: string) {
        this.resources = resources
        this.#key = key
        this.#start()
    }

    static async create(key: string): Promise<Installation> {
        const server = new Installation(await createE2ERuntimeResources({}), key)
        servers.push(server)
        await server.ready()
        return server
    }

    #start(): void {
        const { resources } = this
        const child = Bun.spawn([process.execPath, entry], {
            // Its own folder and environment: no file of the owner reaches this server.
            cwd: resources.dataDirectory,
            env: {
                PATH: process.env.PATH ?? '',
                HOME: resources.dataDirectory,
                NODE_ENV: 'test',
                PORT: String(resources.apiPort),
                DB_FILE_NAME: resources.databaseFile,
                POSTDOT_MEDIA_DIRECTORY: resources.mediaDirectory,
                BETTER_AUTH_URL: resources.apiOrigin,
                POSTDOT_WEB_ORIGIN: resources.apiOrigin,
                BETTER_AUTH_SECRET: 'postdot-backup-restore-test-auth-secret-32-chars',
                POSTDOT_MEDIA_PUBLIC_URL_SECRET:
                    'postdot-backup-restore-test-media-secret-32-chars',
                POSTDOT_PUBLISHER_ENCRYPTION_KEY: this.#key,
            },
            stdout: 'pipe',
            stderr: 'pipe',
        })
        this.#child = child
        for (const stream of [child.stdout, child.stderr])
            void (async () => {
                const decoder = new TextDecoder()
                for await (const chunk of stream) this.log += decoder.decode(chunk)
            })()
        void child.exited.then(code => {
            this.exits.push(code)
            if (!this.#ended) this.#start()
        })
    }

    async ready(): Promise<void> {
        await this.until('the server to answer', async () => {
            const answer = await fetch(`${this.resources.apiOrigin}/api/recovery/status`).catch(
                () => null
            )
            return answer?.ok === true
        })
    }

    async until(what: string, met: () => Promise<boolean>): Promise<void> {
        const deadline = Date.now() + 40_000
        while (!(await met())) {
            if (Date.now() > deadline) throw new Error(`Timed out waiting for ${what}\n${this.log}`)
            await Bun.sleep(100)
        }
    }

    async enter(kind: 'sign-up' | 'sign-in', email: string): Promise<void> {
        const answer = await fetch(`${this.resources.apiOrigin}/api/auth/${kind}/email`, {
            method: 'POST',
            headers: { 'content-type': 'application/json', origin: this.resources.apiOrigin },
            body: JSON.stringify({ email, name: email.split('@')[0], password }),
        })
        expect(answer.status).toBe(200)
        this.#cookie = answer.headers
            .getSetCookie()
            .map(cookie => cookie.split(';', 1)[0])
            .join('; ')
    }

    request(method: string, path: string, body?: object | Uint8Array<ArrayBuffer>) {
        const raw = body instanceof Uint8Array
        return fetch(`${this.resources.apiOrigin}${path}`, {
            method,
            headers: {
                cookie: this.#cookie,
                origin: this.resources.apiOrigin,
                // A picture is the only thing whose type is read; pieces of a backup have none.
                ...(body === undefined
                    ? {}
                    : { 'content-type': raw ? 'image/png' : 'application/json' }),
            },
            ...(body === undefined ? {} : { body: raw ? body : JSON.stringify(body) }),
        })
    }

    async call<Answer>(
        method: string,
        path: string,
        body?: object | Uint8Array<ArrayBuffer>
    ): Promise<Answer> {
        const answer = await this.request(method, path, body)
        if (!answer.ok)
            throw new Error(`${method} ${path}: ${answer.status} ${await answer.text()}`)
        return (answer.status === 204 ? null : await answer.json()) as Answer
    }

    view() {
        return this.call<{
            activity: object | null
            address: string
            check: { id: string; accounts: string; problem: object | null } | null
            lastRestore: { succeeded: boolean; name: string; safetyBackupName: string } | null
            backups: { name: string; size: number; contents: { origin: string } }[]
        }>('GET', backups)
    }

    async idle(): Promise<void> {
        await this.until('the work to end', async () => (await this.view()).activity === null)
    }

    kill(): void {
        this.#child?.kill('SIGKILL')
    }

    async end(): Promise<void> {
        this.#ended = true
        this.#child?.kill('SIGTERM')
        await this.#child?.exited
        await rm(this.resources.dataDirectory, { recursive: true, force: true })
    }
}

async function addProject(server: Installation, name: string): Promise<string> {
    const access = await server.call<{ workspaces?: { id: string }[] }>('GET', '/api/workspaces')
    const { project } = await server.call<{ project: { id: string } }>('POST', '/api/projects', {
        name,
        workspaceId: access.workspaces?.[0]?.id,
    })
    return project.id
}

test('a backup of one installation becomes another one, media and secrets included', async () => {
    const key = '5a'.repeat(32)
    const [first, second] = await Promise.all([Installation.create(key), Installation.create(key)])
    await Promise.all([
        first.enter('sign-up', 'ada@example.com'),
        second.enter('sign-up', 'grace@example.com'),
    ])
    await addProject(first, 'From the first')
    await addProject(second, 'From the second')
    const picture = new Uint8Array(
        Buffer.from(
            'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
            'base64'
        )
    )
    await first.call('POST', '/api/account/avatar', picture)
    await first.call('PUT', '/api/settings/email', {
        host: 'smtp.example.com',
        port: 587,
        secure: false,
        from: 'postdot@example.com',
        username: 'postdot',
        password: 'smtp-secret',
        enabled: true,
    })

    await first.call('POST', backups)
    await first.idle()
    const made = (await first.view()).backups[0]!
    const { url } = await first.call<{ url: string }>('POST', `${backups}/${made.name}/download`, {
        password,
    })
    const bytes = await (await first.request('GET', url)).bytes()
    expect(bytes.byteLength).toBe(made.size)

    const upload = await second.call<{ id: string; chunkBytes: number }>(
        'POST',
        `${backups}/uploads`,
        { size: bytes.byteLength }
    )
    let name: string | null = null
    for (let offset = 0; offset < bytes.byteLength; offset += upload.chunkBytes)
        ({ name } = await second.call<{ name: string | null }>(
            'PUT',
            `${backups}/uploads/${upload.id}?offset=${offset}`,
            bytes.slice(offset, offset + upload.chunkBytes)
        ))
    await second.call('POST', `${backups}/${name}/check`)
    await second.idle()
    const { check, address } = await second.view()
    expect(check).toMatchObject({ accounts: 'kept', problem: null })
    await second.call('POST', `${backups}/restore`, { checkId: check!.id, address, password })
    await second.until('the server to stop', async () => second.exits.length === 1)
    // Not zero, so that "restart on failure" starts it again too.
    expect(second.exits).toEqual([1])
    await second.ready()

    // Everybody signs in again, with the accounts of the backup.
    expect((await second.request('GET', '/api/projects')).status).toBe(401)
    await second.enter('sign-in', 'ada@example.com')
    const projects = await second.call<{ projects: { name: string }[] }>('GET', '/api/projects')
    expect(projects.projects.map(project => project.name)).toEqual(['From the first'])
    expect(await second.call('GET', '/api/settings/recovery')).toMatchObject({ held: true })
    expect(await second.call('GET', '/api/settings/email')).toMatchObject({
        host: 'smtp.example.com',
        hasPassword: true,
    })
    const mediaOf = async (server: Installation) =>
        (
            await Array.fromAsync(
                new Bun.Glob('**/*').scan({ cwd: server.resources.mediaDirectory })
            )
        ).sort()
    expect((await mediaOf(first)).length).toBeGreaterThan(0)
    expect(await mediaOf(second)).toEqual(await mediaOf(first))
    const { user } = await second.call<{ user: { image: string } }>('GET', '/api/auth/get-session')
    expect((await second.request('GET', user.image)).status).toBe(200)
    const after = await second.view()
    expect(after.lastRestore).toMatchObject({ succeeded: true, name })
    // What the second installation held is still there, as a backup like any other.
    const safety = after.backups.find(backup => backup.name === after.lastRestore!.safetyBackupName)
    expect(safety?.contents.origin).toBe('before_restore')

    // It was not the right one after all: back to that state, without resuming deliveries.
    await second.call('POST', `${backups}/${safety!.name}/check`)
    await second.idle()
    const again = await second.view()
    await second.call('POST', `${backups}/restore`, { checkId: again.check!.id, address, password })
    await second.until('the server to stop', async () => second.exits.length === 2)
    await second.ready()
    await second.enter('sign-in', 'grace@example.com')
    const back = await second.call<{ projects: { name: string }[] }>('GET', '/api/projects')
    expect(back.projects.map(project => project.name)).toEqual(['From the second'])
}, 90_000)

test('a server that cannot read the secrets starts all the same, and one that is killed comes back', async () => {
    const [first, second] = await Promise.all([
        Installation.create('5a'.repeat(32)),
        Installation.create('6b'.repeat(32)),
    ])
    await Promise.all([
        first.enter('sign-up', 'ada@example.com'),
        second.enter('sign-up', 'grace@example.com'),
    ])
    await addProject(first, 'From the first')
    await first.call('POST', backups)
    await first.idle()
    const made = (await first.view()).backups[0]!
    const file = `${first.resources.dataDirectory}/backups/${made.name}`
    await Bun.write(`${second.resources.dataDirectory}/backups/${made.name}`, Bun.file(file))

    await second.call('POST', `${backups}/${made.name}/check`)
    await second.idle()
    const { check, address } = await second.view()
    expect(check).toMatchObject({ accounts: 'lost', problem: null })
    await second.call('POST', `${backups}/restore`, { checkId: check!.id, address, password })
    // Killed as soon as its instructions are written, before it could let go of the database.
    await second.until('the instructions of the restore', () =>
        Bun.file(`${second.resources.databaseFile}.restore.json`).exists()
    )
    second.kill()
    await second.until('the server to die', async () => second.exits.length === 1)
    await second.ready()
    await second.enter('sign-in', 'ada@example.com')
    const { projects } = await second.call<{ projects: { name: string }[] }>('GET', '/api/projects')
    expect(projects.map(project => project.name)).toEqual(['From the first'])
}, 90_000)
