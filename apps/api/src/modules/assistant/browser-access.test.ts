import { afterAll, describe, expect, test } from 'bun:test'

import type { ProjectBrowserSessionsStore } from '@postdot/db'

import { createBrowserSessionQueue } from '../projects/browser-queue'
import { AssistantBrowserError, createAssistantBrowser } from './browser'

/**
 * The Assistant's own browser tools ask the same access gate as the panel
 * (SPEC-022 PR 5): once an owner narrows Project browser access to owners
 * only, an editor cannot borrow a tool call to reach the shared sign-in.
 */

const calls: Record<string, unknown>[] = []
const sidecar = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    async fetch(request) {
        if (request.headers.get('authorization') === null) {
            return new Response(null, { status: 401 })
        }
        return Response.json({ url: 'https://blog.example/', read: true })
    },
})
afterAll(() => sidecar.stop(true))

const sessions = {
    ensure: async () => ({
        session: {
            projectId: 'project-1',
            name: 'default',
            archiveId: 'archive-1',
            profileKey: 'a'.repeat(64),
            encryptionVersion: 1,
            encryptionKeyId: 'v1',
            nonce: new Uint8Array(12),
            ciphertext: new Uint8Array(16),
            createdAt: 1,
            updatedAt: 1,
        },
        created: false,
    }),
    read: async () => null,
    auditSessionOpened: async (input: Record<string, unknown>) => {
        calls.push(input)
    },
} as unknown as ProjectBrowserSessionsStore

describe('assistant browser access', () => {
    test('refuses a command for a person the access gate rejects, before reaching the browser', async () => {
        const browser = createAssistantBrowser({
            origin: sidecar.url.origin,
            token: 'browser-test-token-with-at-least-32-chars',
            sessions,
            authorize: async () => false,
        })

        const failure = await browser(
            'project-1',
            'default',
            'assistant',
            'read',
            {},
            {
                actorUserId: 'editor',
            }
        ).catch(error => error)
        expect(failure).toBeInstanceOf(AssistantBrowserError)
        expect(failure).toMatchObject({ status: 403, code: 'BROWSER_ACCESS_DENIED' })
    })

    test('runs the command for a person the gate admits', async () => {
        const browser = createAssistantBrowser({
            origin: sidecar.url.origin,
            token: 'browser-test-token-with-at-least-32-chars',
            sessions,
            authorize: async () => true,
        })

        const result = await browser(
            'project-1',
            'default',
            'assistant',
            'read',
            {},
            {
                actorUserId: 'owner',
            }
        )
        expect(result).toMatchObject({ url: 'https://blog.example/' })
    })

    test('refuses a new start with BROWSER_BUSY when the queue is full, before reaching the browser', async () => {
        const queue = createBrowserSessionQueue({ maxLive: 1 })
        const held = queue.request({ projectId: 'other', userId: 'someone', profile: 'default' })
        queue.claim(held.ticket!)
        const browser = createAssistantBrowser({
            origin: sidecar.url.origin,
            token: 'browser-test-token-with-at-least-32-chars',
            sessions,
            authorize: async () => true,
            queue,
        })

        const failure = await browser(
            'project-1',
            'default',
            'assistant',
            'read',
            {},
            { actorUserId: 'owner' }
        ).catch(error => error)
        expect(failure).toMatchObject({ status: 503, code: 'BROWSER_BUSY' })
        // The refused start left no ticket behind for this project.
        expect(queue.liveTicketFor('project-1', 'default')).toBeUndefined()
        expect(queue.snapshot().live).toBe(1)
    })

    test('fails closed when a gate or queue is configured but no actor is passed', async () => {
        const gated = createAssistantBrowser({
            origin: sidecar.url.origin,
            token: 'browser-test-token-with-at-least-32-chars',
            sessions,
            authorize: async () => true,
        })
        const gatedFailure = await gated('project-1', 'default', 'assistant', 'read', {}, {}).catch(
            error => error
        )
        expect(gatedFailure).toMatchObject({ status: 403, code: 'BROWSER_ACCESS_DENIED' })

        const queued = createAssistantBrowser({
            origin: sidecar.url.origin,
            token: 'browser-test-token-with-at-least-32-chars',
            sessions,
            queue: createBrowserSessionQueue(),
        })
        const queuedFailure = await queued(
            'project-1',
            'default',
            'assistant',
            'read',
            {},
            {}
        ).catch(error => error)
        expect(queuedFailure).toBeInstanceOf(AssistantBrowserError)
        expect(queuedFailure).toMatchObject({ status: 403, code: 'BROWSER_ACCESS_DENIED' })
    })

    test('a command on a live session touches its slot instead of taking a new one', async () => {
        const queue = createBrowserSessionQueue({ maxLive: 1 })
        const browser = createAssistantBrowser({
            origin: sidecar.url.origin,
            token: 'browser-test-token-with-at-least-32-chars',
            sessions,
            authorize: async () => true,
            queue,
        })
        const first = await browser(
            'project-1',
            'default',
            'assistant',
            'read',
            {},
            { actorUserId: 'owner' }
        )
        expect(first).toMatchObject({ url: 'https://blog.example/' })
        expect(queue.snapshot().live).toBe(1)

        // A second command reuses the same slot: still one live session.
        const second = await browser(
            'project-1',
            'default',
            'assistant',
            'read',
            {},
            { actorUserId: 'owner' }
        )
        expect(second).toMatchObject({ url: 'https://blog.example/' })
        expect(queue.snapshot().live).toBe(1)
        expect(queue.liveTicketFor('project-1', 'default')).toBeDefined()
    })
})
