import { describe, expect, it } from 'bun:test'

import { webhookEventTypes } from '@postdot/core'

import { createMobileClient } from './api'
import {
    addWebhook,
    eventLabel,
    inOrder,
    isWebhookAddress,
    listWebhooks,
    pauseWebhook,
    sendAgain,
} from './webhooks'

const server = (status: number, body: unknown) => {
    const calls: string[] = []
    const client = createMobileClient(
        'https://postdot.test',
        { kind: 'apiKey', token: 'key' },
        async (input, init) => {
            calls.push(`${init?.method ?? 'GET'} ${new URL(String(input)).pathname}`)
            return new Response(JSON.stringify(body), {
                status,
                headers: { 'content-type': 'application/json' },
            })
        }
    )
    return { client, calls }
}

describe('webhooks', () => {
    it('stay out of sight of who does not own the project', async () => {
        const { client } = server(403, { error: { code: 'forbidden', message: 'Owners only' } })
        expect(await listWebhooks(client, 'p')).toBeNull()
    })

    it('are reached where the server keeps them', async () => {
        const { client, calls } = server(200, { secret: 'whsec', delivery: { id: 'd2' } })
        const webhook = { id: 'w', url: 'https://a.example', events: [], state: 'paused' } as const
        expect(await addWebhook(client, 'p', { url: webhook.url, events: [] })).toBe('whsec')
        await pauseWebhook(client, 'p', webhook)
        await pauseWebhook(client, 'p', { ...webhook, state: 'active' })
        await sendAgain(client, 'p', 'w', 'd')
        expect(calls).toEqual([
            'POST /api/projects/p/webhooks',
            'POST /api/projects/p/webhooks/w/resume',
            'POST /api/projects/p/webhooks/w/pause',
            'POST /api/projects/p/webhooks/w/deliveries/d/redeliver',
        ])
    })

    it('have a word for every event, and keep one order', () => {
        for (const type of [...webhookEventTypes, 'webhook.test'])
            expect(eventLabel(type)).not.toBeNull()
        expect(eventLabel('publication.unheard_of')).toBeNull()
        expect(inOrder(['publication.failed', 'post.created', 'other'])).toEqual([
            'post.created',
            'publication.failed',
        ])
    })

    it('take a web address without a password or a fragment', () => {
        expect(isWebhookAddress('https://hooks.example/in?key=1')).toBe(true)
        for (const typed of ['', 'hooks.example', 'https://u:p@a.example', 'https://a.example/#x'])
            expect(isWebhookAddress(typed)).toBe(false)
    })
})
