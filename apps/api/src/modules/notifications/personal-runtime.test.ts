import { describe, it } from 'bun:test'

import { expect } from '@playwright/test'
import type { CustomHttpRequest } from '@postdot/custom-http'
import {
    createAccessStore,
    createEventJournalStore,
    createManualStore,
    createNotificationDestinationSecretCipher,
    createPersonalNotificationStore,
} from '@postdot/db'
import { closeTestDatabase, openTestDatabase } from '@postdot/db/testing'
import type { SendMailOptions } from 'nodemailer'

import { createTelegramPersonalAlertAdapter } from '../../providers/telegram/personal-alert-adapter'
import type { PersonalChannelAdapter } from './channels/adapter'
import { createEmailChannelAdapter } from './channels/email-adapter'
import { createNtfyChannelAdapter } from './channels/ntfy-adapter'
import { personalNotificationText } from './messages'
import { createPersonalNotificationRuntime } from './personal-runtime'
import { PersonalNotificationTestError, createPersonalNotificationSender } from './personal-sender'

async function fixture() {
    const database = (await openTestDatabase()).database
    await database.sql.exec(
        `insert into "user" (id, name, email, email_verified, created_at, updated_at) values ('owner', 'Owner', 'owner@example.test', 1, 1, 1)`
    )
    const access = createAccessStore(database)
    await access.claimFirstAccount({ userId: 'owner' })
    const workspace = (await access.getDefaultWorkspace())!
    const project = await createManualStore(database).createProject({
        name: 'Alerts',
        subjectId: 'owner',
        displayName: 'Owner',
        workspaceId: workspace.id,
    })
    await access.ensureProjectOwnerMembership({ projectId: project.project.id, userId: 'owner' })
    const store = createPersonalNotificationStore(database, {
        cipher: createNotificationDestinationSecretCipher({
            keyId: 'personal-runtime-test-v1',
            key: new Uint8Array(32).fill(11),
        }),
        channelIds: ['email', 'ntfy', 'telegram'],
        emailChannelId: 'email',
    })
    const journal = createEventJournalStore(database)
    const append = (name: string) =>
        journal.append({
            id: crypto.randomUUID(),
            projectId: project.project.id,
            actorId: project.actor.id,
            name,
            version: 1,
            subject: { type: 'publication', id: 'publication-1' },
            occurredAt: Date.now(),
        })
    return { database, projectId: project.project.id, store, append }
}

function fakeRequester(
    responder: (request: CustomHttpRequest) => { status: number; body: string }
) {
    const requests: CustomHttpRequest[] = []
    const bodies: string[] = []
    return {
        requests,
        bodies,
        requester: {
            async request(input: CustomHttpRequest) {
                requests.push(input)
                const chunks: Uint8Array[] = []
                if (input.body !== null) {
                    await input.body.write(async chunk => {
                        chunks.push(Uint8Array.from(chunk))
                    })
                }
                bodies.push(Buffer.concat(chunks).toString('utf8'))
                const { status, body } = responder(input)
                return { status, headers: {}, body, bodyTruncated: false }
            },
        },
    }
}

const resolvePublic = async () => [{ address: '93.184.216.34', family: 4 as const }]

function testAdapters(transport?: {
    sendMail(message: SendMailOptions): Promise<unknown>
}): ReadonlyMap<string, PersonalChannelAdapter> {
    return new Map([
        [
            'email',
            createEmailChannelAdapter({
                id: 'email',
                getSmtp: () => ({
                    host: 'smtp.example.test',
                    port: 25,
                    secure: false,
                    from: 'alerts@example.test',
                }),
                ...(transport === undefined ? {} : { transport }),
            }),
        ],
        ['ntfy', createNtfyChannelAdapter()],
        ['telegram', createTelegramPersonalAlertAdapter()],
    ])
}

describe('personal notification sender', () => {
    it('delivers manual due alerts to ntfy with title, priority and click URL', async () => {
        const f = await fixture()
        const seen = fakeRequester(() => ({ status: 200, body: '{"id":"msg-1"}' }))
        const sender = createPersonalNotificationSender({
            store: f.store,
            adapters: testAdapters(),
            webOrigin: 'https://postdot.example.test',
            requester: seen.requester,
            resolveHostname: resolvePublic,
        })
        const runtime = createPersonalNotificationRuntime({ store: f.store, sender })
        try {
            await f.store.setChannelConfig('owner', 'ntfy', {
                configuration: { topic: 'postdot-alerts' },
                secret: 'tk_secret_value',
            })
            await f.store.setPreference('owner', 'manual_due', 'ntfy', true)
            await f.append('publication.due')
            await runtime.start()
            await runtime.runProjects([f.projectId])
            await expect
                .poll(async () => (await f.store.listDeliveries('owner'))[0]?.state)
                .toBe('delivered')
            const deliveries = await f.store.listDeliveries('owner')
            expect(deliveries).toHaveLength(1)
            expect(seen.requests).toHaveLength(1)
            const request = seen.requests[0]!
            expect(request.method).toBe('POST')
            expect(request.url.href).toBe('https://ntfy.sh/postdot-alerts')
            expect(request.headers.Title).toBe('Publication due')
            expect(request.headers.Priority).toBe('3')
            expect(request.headers.Click).toBe(
                `https://postdot.example.test/dashboard/projects/${f.projectId}/publications/publication-1`
            )
            expect(request.headers.Authorization).toBe('Bearer tk_secret_value')
            expect(seen.bodies[0]).toContain('manual publication is due')
            expect(seen.requests[0]!.sensitivePath).toBe(true)
        } finally {
            await runtime.stop()
            await closeTestDatabase(f.database)
        }
    })

    it('classifies Telegram failures for retry and refusal', async () => {
        const f = await fixture()
        try {
            await f.store.setChannelConfig('owner', 'telegram', {
                configuration: { chatId: '42' },
                secret: 'bot-token',
            })
            await f.store.setPreference('owner', 'publication_failed', 'telegram', true)
            await f.append('publication.execution.failed')
            await f.store.project(f.projectId)
            const [delivery] = await f.store.listDeliveries('owner')
            const failing = fakeRequester(() => ({ status: 500, body: 'oops' }))
            const failingSender = createPersonalNotificationSender({
                store: f.store,
                adapters: testAdapters(),
                webOrigin: 'https://postdot.example.test',
                requester: failing.requester,
                resolveHostname: resolvePublic,
            })
            expect(await failingSender.deliver(delivery!)).toMatchObject({
                type: 'retryable_failure',
            })
            const refused = fakeRequester(() => ({ status: 400, body: 'bad request' }))
            const refusedSender = createPersonalNotificationSender({
                store: f.store,
                adapters: testAdapters(),
                webOrigin: 'https://postdot.example.test',
                requester: refused.requester,
                resolveHostname: resolvePublic,
            })
            const direct = await f.store.listDeliveries('owner')
            expect(await refusedSender.deliver(direct[0]!)).toMatchObject({
                type: 'permanent_failure',
            })
            expect(failing.requests[0]!.url.href).toBe(
                'https://api.telegram.org/botbot-token/sendMessage'
            )
            expect(failing.bodies[0]).toContain('"chat_id":"42"')
        } finally {
            await closeTestDatabase(f.database)
        }
    })

    it('reports a clear test failure without leaking the secret', async () => {
        const f = await fixture()
        try {
            const seen = fakeRequester(() => ({ status: 401, body: 'unauthorized' }))
            const sender = createPersonalNotificationSender({
                store: f.store,
                adapters: testAdapters(),
                webOrigin: 'https://postdot.example.test',
                requester: seen.requester,
                resolveHostname: resolvePublic,
            })
            await f.store.setChannelConfig('owner', 'ntfy', {
                configuration: { topic: 'postdot-alerts' },
                secret: 'tk_do_not_leak',
            })
            let error: unknown
            try {
                await sender.sendTest('owner', 'ntfy')
            } catch (caught) {
                error = caught
            }
            expect(error).toBeInstanceOf(PersonalNotificationTestError)
            expect((error as Error).message).toContain('Test failed for ntfy')
            expect((error as Error).message).toContain('401')
            expect((error as Error).message).toContain(
                'Check the server URL, topic and access token.'
            )
            // The failure and the hint are two sentences, never one run-on line (QA 0.8.0 P8).
            expect((error as Error).message).toContain('401. Check the server URL')
            expect((error as Error).message).not.toContain('tk_do_not_leak')
        } finally {
            await closeTestDatabase(f.database)
        }
    })

    it('delivers personal e-mail alerts through the installation transport', async () => {
        const f = await fixture()
        const sent: SendMailOptions[] = []
        const sender = createPersonalNotificationSender({
            store: f.store,
            adapters: testAdapters({
                async sendMail(message: SendMailOptions) {
                    sent.push(message)
                    return { accepted: [message.to] }
                },
            }),
            webOrigin: 'https://postdot.example.test',
            resolveHostname: resolvePublic,
        })
        const runtime = createPersonalNotificationRuntime({ store: f.store, sender })
        try {
            await f.store.setPreference('owner', 'publication_failed', 'email', true)
            await f.append('publication.execution.failed')
            await runtime.start()
            await runtime.runProjects([f.projectId])
            await expect.poll(() => sent.length).toBe(1)
            expect(sent[0]!.to).toBe('owner@example.test')
            expect(sent[0]!.subject).toContain('Publication failed')
            expect(String(sent[0]!.from)).toContain('alerts@example.test')
        } finally {
            await runtime.stop()
            await closeTestDatabase(f.database)
        }
    })

    it('never sends a stored secret to a different server origin', async () => {
        const f = await fixture()
        const seen = fakeRequester(() => ({ status: 200, body: '{"id":"msg-1"}' }))
        const sender = createPersonalNotificationSender({
            store: f.store,
            adapters: testAdapters(),
            webOrigin: 'https://postdot.example.test',
            requester: seen.requester,
            resolveHostname: resolvePublic,
        })
        try {
            await f.store.setChannelConfig('owner', 'ntfy', {
                configuration: { serverUrl: 'https://ntfy.sh', topic: 'stored-topic' },
                secret: 'tk_stored_secret',
            })
            await sender.sendTest('owner', 'ntfy', {
                configuration: { serverUrl: 'https://other.example.test', topic: 'other-topic' },
            })
            expect(seen.requests[0]!.url.href).toBe('https://other.example.test/other-topic')
            expect(seen.requests[0]!.headers.Authorization).toBeUndefined()
            await sender.sendTest('owner', 'ntfy', {
                configuration: { serverUrl: 'https://ntfy.sh', topic: 'same-origin-topic' },
            })
            expect(seen.requests[1]!.headers.Authorization).toBe('Bearer tk_stored_secret')
        } finally {
            await closeTestDatabase(f.database)
        }
    })

    it('renders the alert in the recipient language', async () => {
        const f = await fixture()
        const seen = fakeRequester(() => ({ status: 200, body: '{"id":"msg-1"}' }))
        const sender = createPersonalNotificationSender({
            store: f.store,
            adapters: testAdapters(),
            webOrigin: 'https://postdot.example.test',
            requester: seen.requester,
            resolveHostname: resolvePublic,
        })
        try {
            await f.store.setUserLanguage('owner', 'de')
            await f.store.setChannelConfig('owner', 'ntfy', {
                configuration: { topic: 'postdot-alerts' },
            })
            await f.store.setPreference('owner', 'manual_due', 'ntfy', true)
            await f.append('publication.due')
            await f.store.project(f.projectId)
            const [delivery] = await f.store.listDeliveries('owner')
            expect(await sender.deliver(delivery!)).toEqual({
                type: 'published',
                externalId: 'msg-1',
            })
            const expected = personalNotificationText({
                locale: 'de',
                kind: 'manual_due',
                postTitle: null,
                channelName: null,
            })
            expect(seen.requests[0]!.headers.Title).toBe(expected.title)
            expect(seen.bodies[0]).toContain(expected.body)
        } finally {
            await closeTestDatabase(f.database)
        }
    })
})
