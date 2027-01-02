import { expect, test } from 'bun:test'

import {
    createManualStore,
    createPublisherCredentialCipher,
    createPublisherCredentialStore,
    createPublisherStore,
} from '@postdot/db'
import { closeTestDatabase, openTestDatabase, seedTestWorkspace } from '@postdot/db/testing'
import { linkedinChannelProfile } from '@postdot/linkedin'

import { linkedInPublisherConnectionPolicy } from '../../providers/linkedin/connection-policy'
import { createPublicationWorker } from './worker'

function gate() {
    let release!: () => void
    const promise = new Promise<void>(resolve => {
        release = resolve
    })
    return { promise, release }
}

async function fixture() {
    const database = (await openTestDatabase()).database
    let creationTime = Date.now()
    const manual = createManualStore(database, { now: () => creationTime })
    const credentials = createPublisherCredentialStore(database, {
        cipher: createPublisherCredentialCipher({
            keyId: 'test',
            key: new Uint8Array(32).fill(11),
        }),
    })
    const publisherStore = createPublisherStore(database, {
        credentialRevoker: credentials,
        connectionPolicies: { linkedin: linkedInPublisherConnectionPolicy },
    })
    async function project(name: string) {
        const created = await manual.createProject({
            workspaceId: await seedTestWorkspace(database),
            name,
            subjectId: 'operator',
            displayName: 'Operator',
        })
        const id = created.project.id
        const channel = (await manual.createChannel({
            projectId: id,
            subjectId: 'operator',
            name,
            profile: linkedinChannelProfile,
        }))!
        const credential = await credentials.createPublisherCredential({
            projectId: id,
            connectedByActorId: created.actor.id,
            providerId: 'linkedin',
            externalAccountId: name.replaceAll(' ', '-'),
            scopes: ['openid', 'profile', 'w_member_social'],
            accessToken: 'synthetic',
        })
        if (credential.kind !== 'created') throw new Error('Credential fixture failed')
        expect(
            (
                await publisherStore.createPublisherConnection({
                    projectId: id,
                    channelId: channel.id,
                    subjectId: 'operator',
                    kind: 'linkedin',
                    credentialId: credential.credential.id,
                })
            ).kind
        ).toBe('created')
        return {
            id,
            async enqueue(text: string) {
                creationTime = Date.now()
                const result = await manual.createPost({
                    projectId: id,
                    subjectId: 'operator',
                    sourceContent: { body: { text, format: 'plain_text' }, media: [] },
                    publications: [
                        {
                            channelId: channel.id,
                            deliveryMode: 'automatic',
                            scheduledAt: creationTime,
                        },
                    ],
                })
                expect(result).not.toBeNull()
                return result!.publications[0]!.id
            },
        }
    }
    return {
        database,
        project,
        options: { database, publisherStore, publisherCredentialStore: credentials },
    }
}

async function until(predicate: () => boolean) {
    const deadline = Date.now() + 3_000
    while (!predicate()) {
        if (Date.now() >= deadline)
            throw new Error('Expected dispatch did not occur within three seconds')
        await new Promise(resolve => setTimeout(resolve, 5))
    }
}

test('a blocked project retains one slot while another serves existing and newly arriving projects', async () => {
    const f = await fixture()
    const blocked = gate()
    const first = await f.project('Slow')
    const second = await f.project('Quiet')
    const starts: string[] = []
    const activeProjects = new Set<string>()
    let maximum = 0
    await first.enqueue('slow')
    await second.enqueue('quiet')
    const worker = createPublicationWorker({
        ...f.options,
        builtInProviderRegistry: {
            resolve: () => ({
                providerId: 'linkedin',
                contractId: 'linkedin',
                revision: 'test',
                async execute(input) {
                    expect(activeProjects.has(input.target.projectId)).toBe(false)
                    activeProjects.add(input.target.projectId)
                    maximum = Math.max(maximum, activeProjects.size)
                    const text = String(input.target.content.commentary)
                    starts.push(text)
                    try {
                        if (text === 'slow') await blocked.promise
                        return { type: 'published', externalId: text }
                    } finally {
                        activeProjects.delete(input.target.projectId)
                    }
                },
            }),
        },
    })
    const run = worker.processDueEvents(Date.now())
    try {
        await until(() => starts.includes('quiet') && starts.includes('slow'))
        await first.enqueue('same-project-later')
        expect(starts).not.toContain('same-project-later')
        const arriving = await f.project('Arriving')
        await arriving.enqueue('new-project')
        await worker.replan()
        await until(() => starts.includes('new-project'))
        expect(maximum).toBe(2)
        blocked.release()
        await run
        expect(starts).toContain('same-project-later')
    } finally {
        blocked.release()
        await worker.stop()
        await run
        await closeTestDatabase(f.database)
    }
})

test('stop drains both occupied slots and leaves pending work unclaimed', async () => {
    const f = await fixture()
    const blocked = gate()
    const projects = [await f.project('First'), await f.project('Second'), await f.project('Third')]
    for (const project of projects) await project.enqueue(project.id)
    let started = 0
    const worker = createPublicationWorker({
        ...f.options,
        builtInProviderRegistry: {
            resolve: () => ({
                providerId: 'linkedin',
                contractId: 'linkedin',
                revision: 'test',
                async execute() {
                    started++
                    await blocked.promise
                    return { type: 'published' }
                },
            }),
        },
    })
    const run = worker.processDueEvents(Date.now())
    try {
        await until(() => started === 2)
        let stopped = false
        const stop = worker.stop().then(() => {
            stopped = true
        })
        await Promise.resolve()
        expect(stopped).toBe(false)
        blocked.release()
        await stop
        await run
        expect(started).toBe(2)
        expect(
            (
                await f.database.sql
                    .statement<{ count: number }, []>(
                        "SELECT count(*) AS count FROM jobs WHERE state = 'pending'"
                    )
                    .get()
            )?.count
        ).toBe(1)
    } finally {
        blocked.release()
        await worker.stop()
        await run
        await closeTestDatabase(f.database)
    }
})

test('replies and first comments share publication slots and cannot overlap another effect in their project', async () => {
    const f = await fixture()
    const blocked = gate()
    const first = await f.project('Reply project')
    const second = await f.project('Comment project')
    const third = await f.project('Publication project')
    await first.enqueue('same-project-publication')
    await third.enqueue('unrelated-publication')
    const activeProjects = new Set<string>()
    const starts: string[] = []
    let maximum = 0
    async function effect(projectId: string, kind: string) {
        expect(activeProjects.has(projectId)).toBe(false)
        activeProjects.add(projectId)
        maximum = Math.max(maximum, activeProjects.size)
        starts.push(kind)
        try {
            if (kind === 'reply') await blocked.promise
        } finally {
            activeProjects.delete(projectId)
        }
    }
    function service(projectId: string, kind: string) {
        let pending = true
        return {
            getNextEventAt: async () => (pending ? Date.now() : null),
            async processDueEvent(id: string) {
                if (id !== projectId || !pending) return false
                pending = false
                await effect(id, kind)
                return true
            },
        }
    }
    const worker = createPublicationWorker({
        ...f.options,
        replies: service(first.id, 'reply'),
        firstComments: service(second.id, 'first-comment'),
        builtInProviderRegistry: {
            resolve: () => ({
                providerId: 'linkedin',
                contractId: 'linkedin',
                revision: 'test',
                async execute(input) {
                    await effect(input.target.projectId, String(input.target.content.commentary))
                    return { type: 'published' }
                },
            }),
        },
    })
    const run = worker.processDueEvents(Date.now())
    try {
        await until(
            () =>
                starts.includes('reply') &&
                starts.includes('first-comment') &&
                starts.includes('unrelated-publication')
        )
        expect(maximum).toBeLessThanOrEqual(2)
        expect(starts).toContain('same-project-publication')
    } finally {
        blocked.release()
        await run
        await worker.stop()
        await closeTestDatabase(f.database)
    }
})

test('a publication backlog in concurrent projects cannot starve replies or first comments', async () => {
    const f = await fixture()
    const first = await f.project('Busy-first')
    const second = await f.project('Busy-second')
    for (let index = 0; index < 4; index++) {
        await first.enqueue(`publication-${index}`)
        await second.enqueue(`other-${index}`)
    }
    const starts: string[] = []
    function service(kind: string) {
        let pending = true
        return {
            getNextEventAt: async () => (pending ? Date.now() : null),
            async processDueEvent(projectId: string) {
                if (projectId !== first.id || !pending) return false
                pending = false
                starts.push(kind)
                await new Promise(resolve => setTimeout(resolve, 5))
                return true
            },
        }
    }
    const worker = createPublicationWorker({
        ...f.options,
        replies: service('reply'),
        firstComments: service('first-comment'),
        builtInProviderRegistry: {
            resolve: () => ({
                providerId: 'linkedin',
                contractId: 'linkedin',
                revision: 'test',
                async execute(input) {
                    if (input.target.projectId === first.id)
                        starts.push(String(input.target.content.commentary))
                    await new Promise(resolve => setTimeout(resolve, 5))
                    return { type: 'published' }
                },
            }),
        },
    })
    try {
        await worker.processDueEvents(Date.now())
        expect(starts[0]).toStartWith('publication-')
        expect(starts.slice(1, 3)).toEqual(['reply', 'first-comment'])
        expect(starts).toHaveLength(6)
    } finally {
        await worker.stop()
        await closeTestDatabase(f.database)
    }
})

test('an immediate local backlog yields to stop signals instead of draining in a microtask chain', async () => {
    const f = await fixture()
    const project = await f.project('Immediate-backlog')
    for (let index = 0; index < 10; index++) await project.enqueue(`item-${index}`)
    let started = 0
    let requestStop!: () => void
    const stopped = new Promise<void>((resolve, reject) => {
        requestStop = () => {
            void worker.stop().then(resolve, reject)
        }
    })
    const worker = createPublicationWorker({
        ...f.options,
        builtInProviderRegistry: {
            resolve: () => ({
                providerId: 'linkedin',
                contractId: 'linkedin',
                revision: 'test',
                async execute() {
                    started++
                    if (started === 1) setTimeout(requestStop, 0)
                    return { type: 'published' }
                },
            }),
        },
    })
    const run = worker.processDueEvents(Date.now())
    try {
        await stopped
        await run
        expect(started).toBeGreaterThan(0)
        expect(started).toBeLessThan(10)
    } finally {
        await worker.stop()
        await run
        await closeTestDatabase(f.database)
    }
})

test.skipIf(process.env.POSTDOT_TEST_ENGINE !== 'postgres')(
    'worker recovers a PostgreSQL planning conflict',
    async () => {
        const f = await fixture()
        let now = Date.now()
        let timer: (() => void | Promise<void>) | undefined
        let fail = true
        const errors: unknown[] = []
        const conflict = Object.assign(new Error('synthetic exhausted transaction'), {
            errno: '40001',
        })
        const sql = new Proxy(f.database.sql, {
            get(target, key) {
                if (key === 'statement')
                    return (query: string) => {
                        if (fail && query.includes('select min(event_at)')) {
                            const statement = target.statement(query)
                            return new Proxy(statement, {
                                get(s, method) {
                                    if (method === 'get')
                                        return async () => {
                                            if (fail) {
                                                fail = false
                                                throw conflict
                                            }
                                            return s.get()
                                        }
                                    const value = Reflect.get(s, method, s)
                                    return typeof value === 'function' ? value.bind(s) : value
                                },
                            })
                        }
                        return target.statement(query)
                    }
                const value = Reflect.get(target, key, target)
                return typeof value === 'function' ? value.bind(target) : value
            },
        })
        const worker = createPublicationWorker({
            ...f.options,
            builtInProviderRegistry: { resolve: () => null },
            database: { ...f.database, sql },
            now: () => now,
            onError: error => errors.push(error),
            timers: {
                set: callback => {
                    timer = callback
                    return callback
                },
                clear: () => {
                    timer = undefined
                },
            },
        })
        try {
            await worker.start()
            expect(worker.scheduler.state).toBe('recovering')
            await worker.replan()
            now += 1000
            await timer!()
            expect(errors).toEqual([conflict])
            expect(worker.scheduler.state).toBe('started')
        } finally {
            await worker.stop()
            await closeTestDatabase(f.database)
        }
    }
)

test('worker recovers after a transient storage or database outage and publishes queued work once', async () => {
    const f = await fixture()
    const project = await f.project('Outage')
    const pubId = await project.enqueue('survives outage')
    let now = Date.now()
    let timer: (() => void | Promise<void>) | undefined
    let fail = true
    const delivered: string[] = []
    const transientError =
        f.database.sql.dialect === 'postgres'
            ? Object.assign(new Error('admin shutdown'), { code: '57P01' })
            : Object.assign(new Error('database or disk is full'), { code: 'SQLITE_FULL' })
    const sql = new Proxy(f.database.sql, {
        get(target, key) {
            if (key === 'statement')
                return (query: string) => {
                    const statement = target.statement(query)
                    if (query.toLowerCase().includes('update jobs')) {
                        return new Proxy(statement, {
                            get(s, method) {
                                if (method === 'get' || method === 'run')
                                    return async (...args: unknown[]) => {
                                        if (fail) {
                                            fail = false
                                            throw transientError
                                        }
                                        return (s[method] as (...a: unknown[]) => unknown)(...args)
                                    }
                                const value = Reflect.get(s, method, s)
                                return typeof value === 'function' ? value.bind(s) : value
                            },
                        })
                    }
                    return statement
                }
            const value = Reflect.get(target, key, target)
            return typeof value === 'function' ? value.bind(target) : value
        },
    })
    const worker = createPublicationWorker({
        ...f.options,
        database: { ...f.database, sql },
        builtInProviderRegistry: {
            resolve: () => ({
                providerId: 'linkedin',
                contractId: 'linkedin',
                revision: '1',
                async execute(input) {
                    delivered.push(input.target.publicationId)
                    return { type: 'published', externalId: `ext-${input.target.publicationId}` }
                },
            }),
        },
        now: () => now,
        onError: () => {},
        timers: {
            set: callback => {
                timer = callback
                return callback
            },
            clear: () => {
                timer = undefined
            },
        },
    })
    try {
        await worker.start()
        // First scheduled tick hits transient storage/DB error
        await timer!()
        expect(worker.scheduler.state).toBe('recovering')
        // Recovery timer fires once storage/DB is back
        now += 1_000
        await timer!()
        expect(worker.scheduler.state).toBe('started')
        expect(delivered).toEqual([pubId])
        const row = await f.database.sql
            .statement<{ state: string }, [string]>('select state from publications where id = ?1')
            .get(pubId)
        expect(row?.state).toBe('published')
    } finally {
        await worker.stop()
        await closeTestDatabase(f.database)
    }
})

test('worker preserves a confirmed receipt when the wall clock steps backward during an in-flight publish', async () => {
    const f = await fixture()
    const project = await f.project('ClockStep')
    const pub1 = await project.enqueue('first')
    const pub2 = await project.enqueue('second')
    let now = Date.now() + 5_000
    const delivered: string[] = []
    const worker = createPublicationWorker({
        ...f.options,
        builtInProviderRegistry: {
            resolve: () => ({
                providerId: 'linkedin',
                contractId: 'linkedin',
                revision: '1',
                async execute(input) {
                    delivered.push(input.target.publicationId)
                    if (input.target.publicationId === pub1) {
                        now += 10_000
                    } else {
                        // Wall clock steps backward 30 seconds before returning 200 OK
                        now -= 30_000
                    }
                    return { type: 'published', externalId: `ext-${input.target.publicationId}` }
                },
            }),
        },
        now: () => now,
        leaseDuration: 60_000,
    })
    try {
        await worker.processDueEvents(now)
        expect(delivered).toEqual([pub1, pub2])
        const states = await Promise.all(
            [pub1, pub2].map(id =>
                f.database.sql
                    .statement<{ state: string }, [string]>(
                        'select state from publications where id = ?1'
                    )
                    .get(id)
            )
        )
        expect(states.map(row => row?.state)).toEqual(['published', 'published'])
    } finally {
        await worker.stop()
        await closeTestDatabase(f.database)
    }
})
