import { expect, it } from 'bun:test'

import { assistantReferenceToken, parseAssistantReferences } from '@postdot/core'

import { conversationTitle } from './conversation-title'
import { nameConversation } from './provider'
import { defaultAssistantLimits } from './settings'

it('keeps a readable fallback when the title provider fails', async () => {
    const question = '  Find my\n   upcoming posts.  '
    expect(conversationTitle(question)).toBe('Find my upcoming posts.')
    expect(conversationTitle('a'.repeat(90))).toHaveLength(80)
    const server = Bun.serve({
        port: 0,
        hostname: '127.0.0.1',
        fetch: () => new Response('Unavailable', { status: 400 }),
    })
    try {
        expect(
            await nameConversation(
                {
                    provider: 'openai-compatible',
                    baseUrl: `${server.url}v1`,
                    model: 'fixture',
                    contextWindow: null,
                    limits: defaultAssistantLimits,
                },
                question,
                'You have three scheduled posts.'
            )
        ).toBe('Find my upcoming posts.')
    } finally {
        await server.stop(true)
    }
})

it('round-trips typed reference IDs and rejects malformed tokens', () => {
    const reference = {
        kind: 'publication',
        title: 'Release',
        id: 'pub-1',
        projectId: 'project-1',
    } as const
    const token = assistantReferenceToken(reference)
    expect(parseAssistantReferences(`Read ${token} and @[invalid](publication:../:id)`)).toEqual([
        reference,
    ])
    expect(conversationTitle(`Read ${token}`)).toBe('Read @Release')
})
