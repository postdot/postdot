import { expect, test } from 'bun:test'

import { createAuth, type PostdotAuth } from '@postdot/auth'
import {
    createAccessStore,
    createAgenticAutomationStore,
    createAssistantUsageStore,
    type AccessStore,
} from '@postdot/db'
import { closeTestDatabase, openTestDatabase } from '@postdot/db/testing'

import { createApp } from '../../app'
import { createAuthenticatedElysia } from '../../plugins/auth'
import { createPublisherRuntime } from '../publishers/runtime'
import { registerAutomationRoutes } from './automation-routes'
import {
    createAutomationRunner,
    type AutomationExecutionContext,
    type AutomationExecutor,
} from './automation-runtime'

const origin = 'http://localhost:3000'
const now = 1_800_000_000_000 // 2027-01-15T08:00:00Z

interface AutomationBody {
    id: string
    ownerUserId: string
    allowedActions: string[]
    status: string
    pausedReason: string | null
    nextRunAt: number | null
    schedule: { daysOfWeek: number[]; hour: number; minute: number; timeZone: string } | null
}

async function fixture(run: (f: Awaited<ReturnType<typeof setup>>) => Promise<void>) {
    const f = await setup()
    try {
        await run(f)
    } finally {
        await closeTestDatabase(f.database)
    }
}

async function setup() {
    const database = (await openTestDatabase()).database
    const access = createAccessStore(database, { now: () => now })
    const auth = createAuth(database, {
        baseURL: origin,
        secret: 'automation-routes-secret-over-32-characters',
        access,
        allowAdditionalSignups: 'members',
    })
    const publisher = createPublisherRuntime(database, {
        apiOrigin: origin,
        webOrigin: origin,
        publisherEncryptionKey: new Uint8Array(32).fill(7),
        publisherEncryptionKeyId: 'automation-routes',
    })
    const executions: AutomationExecutionContext[] = []
    const executor: AutomationExecutor = {
        async execute(context) {
            executions.push(context)
            return {
                status: 'completed',
                summary: 'Checked and fixed.',
                actionsTaken: ['publish_post'],
                inputTokens: 30,
                outputTokens: 20,
                totalTokens: 50,
                provider: 'openai',
                model: 'gpt-5',
            }
        },
    }
    const usage = createAssistantUsageStore(database, { now: () => now })
    const runner = createAutomationRunner({
        store: createAgenticAutomationStore(database, { now: () => now }),
        usage,
        access,
        executor,
        now: () => now,
    })
    const app = createApp({
        database,
        access,
        auth,
        publisher,
        manualStore: { now: () => now },
        automations: { runNow: input => runner.runNow(input) },
    })
    let cookie = ''
    const call = (path: string, method = 'GET', body?: unknown) =>
        app.handle(
            new Request(origin + path, {
                method,
                headers: { origin, 'content-type': 'application/json', cookie },
                ...(body === undefined ? {} : { body: JSON.stringify(body) }),
            })
        )

    const signup = await call('/api/auth/sign-up/email', 'POST', {
        name: 'Automation owner',
        email: 'automations@postdot.local',
        password: 'automation-routes-password-123',
    })
    expect(signup.status).toBe(200)
    cookie = signup.headers.get('set-cookie')!.split(';', 1)[0]!
    const ownerRow = await database.sql
        .statement<{ readonly id: string }>('select "id" from "user" where "email" = ?1')
        .get('automations@postdot.local')

    const created = await call('/api/projects', 'POST', { name: 'Automations' })
    expect(created.status).toBe(201)
    const projectId = ((await created.json()) as { project: { id: string } }).project.id
    const root = `/api/projects/${projectId}/automations`

    const signUpUser = async (email: string) => {
        const response = await app.handle(
            new Request(origin + '/api/auth/sign-up/email', {
                method: 'POST',
                headers: { origin, 'content-type': 'application/json' },
                body: JSON.stringify({
                    name: email,
                    email,
                    password: 'automation-routes-password-123',
                }),
            })
        )
        expect(response.status).toBe(200)
        const userCookie = response.headers.get('set-cookie')!.split(';', 1)[0]!
        const userCall = (path: string, method = 'GET', body?: unknown) =>
            app.handle(
                new Request(origin + path, {
                    method,
                    headers: { origin, 'content-type': 'application/json', cookie: userCookie },
                    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
                })
            )
        const row = await database.sql
            .statement<{ readonly id: string }>('select "id" from "user" where "email" = ?1')
            .get(email)
        return { call: userCall, userId: row!.id }
    }

    return {
        call,
        root,
        projectId,
        database,
        access,
        usage,
        executions,
        ownerId: ownerRow!.id,
        signUpUser,
    }
}

const scheduledBody = {
    name: 'Morning fixer',
    instructions: 'Check failed channels and get them moving again.',
    triggerKind: 'schedule',
    schedule: { daysOfWeek: [0, 1, 2, 3, 4, 5, 6], hour: 9, minute: 30, timeZone: 'UTC' },
    allowedActions: ['draft', 'publish'],
}

test('an editor creates, reads, edits and deletes an automation with its publish grant', async () => {
    await fixture(async ({ call, root, ownerId }) => {
        const createdResponse = await call(root, 'POST', scheduledBody)
        expect(createdResponse.status).toBe(201)
        const created = (await createdResponse.json()) as AutomationBody
        expect(created.ownerUserId).toBe(ownerId)
        expect(created.allowedActions).toEqual(['draft', 'publish'])
        expect(created.schedule).toEqual(scheduledBody.schedule)
        expect(created.nextRunAt).toBe(Date.UTC(2027, 0, 15, 9, 30))
        expect(created.status).toBe('active')

        const listed = await call(root)
        expect(listed.status).toBe(200)
        expect(await listed.json()).toMatchObject({ canManage: true })
        expect(
            (
                (await (await call(root)).json()) as { automations: AutomationBody[] }
            ).automations.map(a => a.id)
        ).toEqual([created.id])

        const fetched = await call(`${root}/${created.id}`)
        expect(fetched.status).toBe(200)
        expect(((await fetched.json()) as AutomationBody).id).toBe(created.id)

        // Removing publish takes effect at once, on the stored record.
        const patched = await call(`${root}/${created.id}`, 'PATCH', {
            allowedActions: ['draft'],
        })
        expect(patched.status).toBe(200)
        expect(((await patched.json()) as AutomationBody).allowedActions).toEqual(['draft'])

        const paused = await call(`${root}/${created.id}`, 'PATCH', { status: 'paused' })
        expect(paused.status).toBe(200)
        expect(await paused.json()).toMatchObject({
            status: 'paused',
            pausedReason: 'Paused by hand.',
        })
        const resumed = await call(`${root}/${created.id}`, 'PATCH', { status: 'active' })
        expect(await resumed.json()).toMatchObject({ status: 'active', pausedReason: null })

        const removed = await call(`${root}/${created.id}`, 'DELETE')
        expect(removed.status).toBe(200)
        expect(await removed.json()).toEqual({ deleted: true })
        expect((await call(`${root}/${created.id}`)).status).toBe(404)
    })
})

test('invalid schedules and foreign channels are refused at creation', async () => {
    await fixture(async ({ call, root }) => {
        const noSchedule = await call(root, 'POST', {
            name: 'No when',
            instructions: 'Check things.',
            triggerKind: 'schedule',
        })
        expect(noSchedule.status).toBe(400)
        expect(await noSchedule.json()).toMatchObject({
            error: { code: 'invalid_schedule' },
        })

        const badZone = await call(root, 'POST', {
            ...scheduledBody,
            schedule: { daysOfWeek: [1], hour: 9, minute: 0, timeZone: 'Nowhere/Special' },
        })
        expect(badZone.status).toBe(400)

        const manualWithSchedule = await call(root, 'POST', {
            name: 'Manual',
            instructions: 'Check things.',
            triggerKind: 'manual',
            schedule: scheduledBody.schedule,
        })
        expect(manualWithSchedule.status).toBe(400)

        const foreignChannel = await call(root, 'POST', {
            ...scheduledBody,
            channelIds: ['channel-that-is-not-here'],
        })
        expect(foreignChannel.status).toBe(400)
        expect(await foreignChannel.json()).toMatchObject({
            error: { code: 'invalid_channel' },
        })
    })
})

test('a viewer reads but cannot write, and a non-member sees nothing', async () => {
    await fixture(async ({ call, root, projectId, database, access, signUpUser }) => {
        const created = (await (await call(root, 'POST', scheduledBody)).json()) as AutomationBody

        const viewer = await signUpUser('automation-viewer@postdot.local')
        await database.sql
            .statement('update "user" set "role" = \'user\' where "id" = ?1')
            .run(viewer.userId)
        await database.sql
            .statement('update "instance_memberships" set "role" = \'member\' where "user_id" = ?1')
            .run(viewer.userId)
        await access.grantProjectUserAccess({ projectId, userId: viewer.userId, role: 'viewer' })

        expect((await viewer.call(root)).status).toBe(200)
        expect(await (await viewer.call(root)).json()).toMatchObject({ canManage: false })
        expect((await viewer.call(`${root}/${created.id}`)).status).toBe(200)
        expect((await viewer.call(`${root}/${created.id}/runs`)).status).toBe(200)
        expect((await viewer.call(root, 'POST', scheduledBody)).status).toBe(403)
        expect((await viewer.call(`${root}/${created.id}`, 'PATCH', { name: 'Nope' })).status).toBe(
            403
        )
        expect((await viewer.call(`${root}/${created.id}`, 'DELETE')).status).toBe(403)
        expect((await viewer.call(`${root}/${created.id}/run`, 'POST')).status).toBe(403)

        const stranger = await signUpUser('automation-stranger@postdot.local')
        expect((await stranger.call(root)).status).toBe(404)
        expect((await stranger.call(`${root}/${created.id}`)).status).toBe(404)
        expect((await stranger.call(`${root}/${created.id}/run`, 'POST')).status).toBe(404)
    })
})

test('run now executes through the runner and records readable history', async () => {
    await fixture(async ({ call, root, executions }) => {
        const created = (await (await call(root, 'POST', scheduledBody)).json()) as AutomationBody

        const runResponse = await call(`${root}/${created.id}/run`, 'POST')
        expect(runResponse.status).toBe(200)
        const run = (await runResponse.json()) as {
            status: string
            triggeredBy: string
            summary: string
            actionsTaken: string[]
            totalTokens: number
        }
        expect(run).toMatchObject({
            status: 'completed',
            triggeredBy: 'manual',
            summary: 'Checked and fixed.',
            actionsTaken: ['publish_post'],
            totalTokens: 50,
        })
        expect(executions).toHaveLength(1)
        expect(executions[0]?.allowedActions).toEqual(['draft', 'publish'])

        const runs = await call(`${root}/${created.id}/runs`)
        expect(runs.status).toBe(200)
        const body = (await runs.json()) as { runs: { status: string }[] }
        expect(body.runs.map(item => item.status)).toEqual(['completed'])
    })
})

test('the kill switch answers 429 and still records the refused run', async () => {
    await fixture(async ({ call, root, usage, executions }) => {
        const created = (await (await call(root, 'POST', scheduledBody)).json()) as AutomationBody
        await usage.updateBudgetSettings({ automationsPaused: true })

        const refused = await call(`${root}/${created.id}/run`, 'POST')
        expect(refused.status).toBe(429)
        expect(await refused.json()).toMatchObject({
            error: { code: 'automations_paused' },
        })
        expect(executions).toHaveLength(0)

        const body = (await (await call(`${root}/${created.id}/runs`)).json()) as {
            runs: { status: string }[]
        }
        expect(body.runs.map(item => item.status)).toEqual(['paused'])
    })
})

test('a paused automation answers 409 until resumed', async () => {
    await fixture(async ({ call, root, executions }) => {
        const created = (await (await call(root, 'POST', scheduledBody)).json()) as AutomationBody
        await call(`${root}/${created.id}`, 'PATCH', {
            status: 'paused',
            pausedReason: 'Waiting for a fix.',
        })

        const refused = await call(`${root}/${created.id}/run`, 'POST')
        expect(refused.status).toBe(409)
        expect(await refused.json()).toMatchObject({
            error: { code: 'automation_paused', message: 'Waiting for a fix.' },
        })
        expect(executions).toHaveLength(0)
    })
})

test('run now answers 409 while a run is already in progress', async () => {
    await fixture(async ({ call, root, projectId, database, ownerId, executions }) => {
        const created = (await (await call(root, 'POST', scheduledBody)).json()) as AutomationBody
        const store = createAgenticAutomationStore(database, { now: () => now })
        const planted = await store.startAutomationRun({
            automationId: created.id,
            projectId,
            triggeredBy: 'manual',
            triggeredByUserId: ownerId,
            scheduledFor: null,
            startedAt: now,
        })
        expect(planted).not.toBeNull()

        const refused = await call(`${root}/${created.id}/run`, 'POST')
        expect(refused.status).toBe(409)
        expect(await refused.json()).toMatchObject({
            error: { code: 'automation_already_running' },
        })
        expect(executions).toHaveLength(0)
    })
})

test('an edit that keeps the schedule preserves a missed next run', async () => {
    await fixture(async ({ call, root, projectId, database }) => {
        const created = (await (await call(root, 'POST', scheduledBody)).json()) as AutomationBody
        const missed = now - 3_600_000
        const store = createAgenticAutomationStore(database, { now: () => now })
        await store.updateAutomation(projectId, created.id, {
            nextRunAt: missed,
            updatedAt: now,
        })

        const echoed = await call(`${root}/${created.id}`, 'PATCH', {
            name: 'Renamed fixer',
            triggerKind: 'schedule',
            schedule: scheduledBody.schedule,
        })
        expect(echoed.status).toBe(200)
        expect(((await echoed.json()) as AutomationBody).nextRunAt).toBe(missed)

        const changed = await call(`${root}/${created.id}`, 'PATCH', {
            schedule: { ...scheduledBody.schedule, hour: 10 },
        })
        expect(changed.status).toBe(200)
        expect(((await changed.json()) as AutomationBody).nextRunAt).toBe(
            Date.UTC(2027, 0, 15, 10, 30)
        )
    })
})

test('creation fails closed when the channel list cannot be read', async () => {
    const { database } = await openTestDatabase()
    try {
        await database.sql
            .statement(
                `insert into "user" (id, name, email, email_verified, created_at, updated_at)
                 values ('ada', 'Ada', 'ada@postdot.local', 0, 1, 1)`
            )
            .run()
        await database.sql
            .statement(`insert into "projects" (id, name) values ('project-channels', 'Channels')`)
            .run()
        const auth = {
            api: {
                getSession: async () => ({
                    user: {
                        id: 'ada',
                        name: 'Ada',
                        email: 'ada@postdot.local',
                        twoFactorEnabled: true,
                    },
                    session: { id: 'session-1' },
                }),
            },
        } as unknown as PostdotAuth
        const access = {
            canAccessProject: async () => true,
            isInstanceAdmin: async () => false,
        } as unknown as AccessStore
        const app = registerAutomationRoutes(createAuthenticatedElysia(auth), {
            store: createAgenticAutomationStore(database, { now: () => now }),
            access,
            now: () => now,
            listChannelIds: async () => null,
        })
        const post = (body: unknown) =>
            app.handle(
                new Request(origin + '/api/projects/project-channels/automations', {
                    method: 'POST',
                    headers: { origin, 'content-type': 'application/json' },
                    body: JSON.stringify(body),
                })
            )

        const refused = await post({ ...scheduledBody, channelIds: ['channel-1'] })
        expect(refused.status).toBe(400)
        expect(await refused.json()).toMatchObject({
            error: { code: 'invalid_channel' },
        })

        // With no channel restriction there is nothing to validate.
        const allowed = await post(scheduledBody)
        expect(allowed.status).toBe(201)
    } finally {
        await closeTestDatabase(database)
    }
})

test('event triggers require a valid event kind and take no schedule', async () => {
    await fixture(async ({ call, root }) => {
        const createdResponse = await call(root, 'POST', {
            name: 'Comment watcher',
            instructions: 'Draft a reply to new comments.',
            triggerKind: 'event',
            eventKind: 'comment_received',
            allowedActions: ['draft', 'reply_comments'],
        })
        expect(createdResponse.status).toBe(201)
        const created = (await createdResponse.json()) as AutomationBody
        expect(created).toMatchObject({
            triggerKind: 'event',
            eventKind: 'comment_received',
            schedule: null,
            nextRunAt: null,
        })

        const missingKind = await call(root, 'POST', {
            name: 'No kind',
            instructions: 'Check things.',
            triggerKind: 'event',
        })
        expect(missingKind.status).toBe(400)
        expect(await missingKind.json()).toMatchObject({
            error: { code: 'invalid_trigger' },
        })

        const bogusKind = await call(root, 'POST', {
            name: 'Bogus kind',
            instructions: 'Check things.',
            triggerKind: 'event',
            eventKind: 'something_else',
        })
        // An unknown event kind never passes the request schema.
        expect(bogusKind.status).toBe(422)

        const manualWithKind = await call(root, 'POST', {
            name: 'Manual with kind',
            instructions: 'Check things.',
            triggerKind: 'manual',
            eventKind: 'feed_item',
        })
        expect(manualWithKind.status).toBe(400)
        expect(await manualWithKind.json()).toMatchObject({
            error: { code: 'invalid_trigger' },
        })

        const eventWithSchedule = await call(root, 'POST', {
            name: 'Event with schedule',
            instructions: 'Check things.',
            triggerKind: 'event',
            eventKind: 'publication_failed',
            schedule: scheduledBody.schedule,
        })
        expect(eventWithSchedule.status).toBe(400)

        // Switching kinds on edit keeps the stored event kind.
        const renamed = await call(`${root}/${created.id}`, 'PATCH', { name: 'Renamed watcher' })
        expect(renamed.status).toBe(200)
        expect(await renamed.json()).toMatchObject({
            name: 'Renamed watcher',
            triggerKind: 'event',
            eventKind: 'comment_received',
        })

        // Switching to manual clears the event kind and any next instant.
        const manual = await call(`${root}/${created.id}`, 'PATCH', { triggerKind: 'manual' })
        expect(manual.status).toBe(200)
        expect(await manual.json()).toMatchObject({
            triggerKind: 'manual',
            eventKind: null,
            nextRunAt: null,
        })
    })
})
