import { expect, test } from 'bun:test'

import type { RemoteEditContent } from '@postdot/core'

import { resolveEditResponse } from '../modules/projects/publication-remote-edit-service'
import type { EditTarget } from './edit-contract'
import { providerEdit } from './edit-registry'

const target: EditTarget = {
    publicationId: 'published',
    projectId: 'project',
    channelId: 'channel',
    connectionId: 'connection',
    credentialId: 'credential',
    externalAccountId: '123456789012345678',
    destinationId: '123456789012345678',
    destinationType: 'channel',
    endpointUrl: 'https://social.example',
    externalId: '222222222222222222',
    externalUrl: null,
    scopes: ['write:statuses', 'pages_manage_posts', 'w_member_social'],
    content: {},
}

const text = { text: 'Updated text' }
const token = 'fixture-token'
const cases: {
    provider: string
    target?: Partial<EditTarget>
    content: RemoteEditContent
    method: 'PUT' | 'PATCH' | 'POST'
    path: string
    headers?: Record<string, string>
    body: unknown
    response: () => Response
    failure: () => Response
    failureCode: string
}[] = [
    {
        provider: 'mastodon',
        content: text,
        method: 'PUT',
        path: '/api/v1/statuses/222222222222222222',
        headers: { authorization: 'Bearer fixture-token' },
        body: { status: text.text },
        response: () => Response.json({ id: target.externalId }),
        failure: () => Response.json({ error: 'Validation failed' }, { status: 422 }),
        failureCode: 'invalid_content',
    },
    {
        provider: 'devto',
        target: { destinationType: 'account', externalId: '42' },
        content: {
            ...text,
            title: 'Updated',
            tags: ['bun'],
            coverUrl: 'https://assets.example/cover.png',
            canonicalUrl: 'https://blog.example/article',
            series: 'Release notes',
        },
        method: 'PUT',
        path: '/api/articles/42',
        headers: { 'api-key': 'fixture-token' },
        body: {
            article: {
                title: 'Updated',
                body_markdown: text.text,
                tags: ['bun'],
                main_image: 'https://assets.example/cover.png',
                canonical_url: 'https://blog.example/article',
                series: 'Release notes',
            },
        },
        response: () => Response.json({ id: 42 }),
        failure: () => Response.json({ error: 'Unauthorized' }, { status: 401 }),
        failureCode: 'authentication_required',
    },
    {
        provider: 'discord',
        content: text,
        method: 'PATCH',
        path: '/api/v10/channels/123456789012345678/messages/222222222222222222',
        headers: { authorization: 'Bot fixture-token' },
        body: { content: text.text, allowed_mentions: { parse: [] } },
        response: () => Response.json({ id: target.externalId }),
        failure: () =>
            Response.json(
                { code: 50005, message: 'Cannot edit a message authored by another user' },
                { status: 403 }
            ),
        failureCode: 'forbidden',
    },
    {
        provider: 'telegram',
        target: { destinationId: '-1001234567890', externalId: '-1001234567890:42' },
        content: text,
        method: 'POST',
        path: `/bot${token}/editMessageText`,
        body: { chat_id: '-1001234567890', message_id: 42, text: text.text },
        response: () => Response.json({ ok: true, result: { message_id: 42 } }),
        failure: () =>
            Response.json(
                { ok: false, description: "Bad Request: message can't be edited" },
                { status: 400 }
            ),
        failureCode: 'edit_not_allowed',
    },
    {
        provider: 'telegram',
        target: {
            destinationId: '-1001234567890',
            externalId: '-1001234567890:42,43',
            content: { media: [{}, {}] },
        },
        content: text,
        method: 'POST',
        path: `/bot${token}/editMessageCaption`,
        body: { chat_id: '-1001234567890', message_id: 42, caption: text.text },
        response: () => Response.json({ ok: true, result: { message_id: 42 } }),
        failure: () =>
            Response.json({ ok: false, description: 'Too Many Requests' }, { status: 429 }),
        failureCode: 'rate_limited',
    },
    {
        provider: 'linkedin',
        target: { destinationType: 'member', externalId: 'urn:li:ugcPost:42' },
        content: text,
        method: 'POST',
        path: '/rest/posts/urn%3Ali%3A' + 'ugcPost%3A42',
        headers: { 'x-restli-method': 'PARTIAL_UPDATE', 'x-restli-protocol-version': '2.0.0' },
        body: { patch: { $set: { commentary: text.text } } },
        response: () => new Response(null, { status: 204 }),
        failure: () => Response.json({ message: 'Not found' }, { status: 404 }),
        failureCode: 'remote_post_not_found',
    },
    {
        provider: 'facebook',
        target: { externalId: '123456789012345678_42' },
        content: text,
        method: 'POST',
        path: '/v26.0/123456789012345678_42',
        body: new URLSearchParams({ message: text.text }),
        response: () => Response.json({ success: true }),
        failure: () => Response.json({ error: { code: 190 } }, { status: 400 }),
        failureCode: 'authentication_required',
    },
]

for (const fixture of cases) {
    test(`${fixture.provider} edit uses ${fixture.method} ${fixture.path} and maps its response`, async () => {
        const adapter = providerEdit(fixture.provider)!
        const request = adapter.prepareRequest(
            { ...target, ...fixture.target },
            token,
            fixture.content
        )
        if ('state' in request) throw new Error(request.message)
        expect(new URL(request.url).pathname).toBe(fixture.path)
        expect(request.method).toBe(fixture.method)
        expect(request.headers).toMatchObject(fixture.headers ?? {})
        expect(request.body).toEqual(fixture.body)
        expect(await resolveEditResponse(request, fixture.response())).toEqual({ state: 'updated' })
        expect(await resolveEditResponse(request, fixture.failure())).toMatchObject({
            state: 'failed',
            code: fixture.failureCode,
        })
        expect(
            await resolveEditResponse(request, new Response(null, { status: 504 }))
        ).toMatchObject({
            state: 'uncertain',
            code: 'provider_timeout',
        })
        expect(
            await resolveEditResponse(request, Response.json({ unexpected: true }))
        ).toMatchObject({
            state: 'uncertain',
        })
    })
}

test('describes poll constraints through explicit provider capabilities', () => {
    const source = { ...target, content: { poll: { options: ['A', 'B'] } } }
    expect(providerEdit('mastodon')?.describe(source)).toMatchObject({ notice: 'poll_votes' })
    expect(providerEdit('telegram')?.describe(source)).toHaveProperty('error')
    for (const id of ['bluesky', 'x', 'instagram', 'manual'])
        expect(providerEdit(id)).toBeUndefined()
})
