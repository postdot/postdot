import { describe, expect, it } from 'bun:test'

import type { WordPressFetcher } from './contract'
import { createWordPressPublisher } from './publisher'

const SITE_URL = 'https://blog.example.test'
const USERNAME = 'editor'
const APPLICATION_PASSWORD = 'correct horse battery staple'

interface RecordedCall {
    readonly url: string
    readonly init?: RequestInit
}

function recordingFetcher(responses: readonly Response[]) {
    const calls: RecordedCall[] = []
    const fetcher: WordPressFetcher = async (input, init) => {
        calls.push({ url: String(input), init })
        const response = responses[calls.length - 1]
        if (response === undefined) throw new Error('No recorded response left')
        return response
    }
    return { calls, fetcher }
}

function authorizationOf(call: RecordedCall): string {
    return new Headers(call.init?.headers).get('authorization') ?? ''
}

function expectedBasicAuth(): string {
    return `Basic ${Buffer.from(`${USERNAME}:${APPLICATION_PASSWORD}`, 'utf8').toString('base64')}`
}

function wpError(status: number, code = 'rest_error', message = 'WordPress error'): Response {
    return Response.json({ code, message, data: { status } }, { status })
}

function meResponse(overrides: Record<string, unknown> = {}): Response {
    return Response.json({
        id: 42,
        name: 'Paula Editor',
        slug: 'paula',
        capabilities: { edit_posts: true, publish_posts: true },
        ...overrides,
    })
}

describe('WordPress publisher verification', () => {
    it('verifies the current user with Basic auth and reads the site title', async () => {
        const { calls, fetcher } = recordingFetcher([
            meResponse(),
            Response.json({ name: 'Field Notes', url: 'https://blog.example.test' }),
        ])
        const publisher = createWordPressPublisher({ fetcher })

        const result = await publisher.verifySite({
            siteUrl: `${SITE_URL}/`,
            username: USERNAME,
            applicationPassword: APPLICATION_PASSWORD,
        })

        expect(result).toEqual({
            kind: 'success',
            value: {
                userId: '42',
                name: 'Paula Editor',
                slug: 'paula',
                siteName: 'Field Notes',
                siteUrl: SITE_URL,
            },
        })
        expect(calls).toHaveLength(2)
        expect(calls[0]!.url).toBe(`${SITE_URL}/wp-json/wp/v2/users/me?context=edit`)
        expect(authorizationOf(calls[0]!)).toBe(expectedBasicAuth())
        expect(new Headers(calls[0]!.init?.headers).get('user-agent')).toBe('Postdot/0.1')
        expect(calls[1]!.url).toBe(`${SITE_URL}/wp-json?_fields=name,url`)
    })

    it('falls back to the hostname when the site title is unavailable', async () => {
        const { fetcher } = recordingFetcher([meResponse(), wpError(404)])
        const publisher = createWordPressPublisher({ fetcher })

        const result = await publisher.verifySite({
            siteUrl: SITE_URL,
            username: USERNAME,
            applicationPassword: APPLICATION_PASSWORD,
        })

        expect(result).toMatchObject({
            kind: 'success',
            value: { siteName: 'blog.example.test' },
        })
    })

    it('accepts a user without a capabilities block', async () => {
        const { fetcher } = recordingFetcher([
            Response.json({ id: 7, slug: 'sam' }),
            Response.json({ name: 'Notes', url: SITE_URL }),
        ])
        const publisher = createWordPressPublisher({ fetcher })

        const result = await publisher.verifySite({
            siteUrl: SITE_URL,
            username: USERNAME,
            applicationPassword: APPLICATION_PASSWORD,
        })

        expect(result).toMatchObject({ kind: 'success', value: { userId: '7', slug: 'sam' } })
    })

    it('rejects contributors who can edit but not publish posts as forbidden', async () => {
        const { calls, fetcher } = recordingFetcher([
            meResponse({ capabilities: { edit_posts: true, publish_posts: false } }),
        ])
        const publisher = createWordPressPublisher({ fetcher })

        const result = await publisher.verifySite({
            siteUrl: SITE_URL,
            username: USERNAME,
            applicationPassword: APPLICATION_PASSWORD,
        })

        expect(result).toMatchObject({
            kind: 'failure',
            outcome: { type: 'permanent_failure', code: 'forbidden' },
        })
        expect(calls).toHaveLength(1)
    })

    it('requires an injected fetcher', () => {
        expect(() =>
            createWordPressPublisher({} as Parameters<typeof createWordPressPublisher>[0])
        ).toThrow(TypeError)
    })
})

describe('WordPress publisher publishing', () => {
    it('publishes converted HTML with status, excerpt and slug', async () => {
        const { calls, fetcher } = recordingFetcher([
            Response.json(
                { id: 1234, link: 'https://blog.example.test/hello-wordpress/' },
                { status: 201 }
            ),
        ])
        const publisher = createWordPressPublisher({ fetcher })

        const outcome = await publisher.publishPost({
            siteUrl: SITE_URL,
            username: USERNAME,
            applicationPassword: APPLICATION_PASSWORD,
            title: 'Hello WordPress',
            bodyText:
                '# Hello\n\nFirst **post** with a [link](https://example.test).\n\n- One\n- Two',
            status: 'draft',
            excerpt: 'A short hello.',
            slug: 'hello-wordpress',
        })

        expect(outcome).toEqual({
            type: 'published',
            externalId: '1234',
            externalUrl: 'https://blog.example.test/hello-wordpress/',
        })
        expect(calls[0]!.url).toBe(`${SITE_URL}/wp-json/wp/v2/posts?_fields=id,link`)
        expect(calls[0]!.init?.method).toBe('POST')
        expect(authorizationOf(calls[0]!)).toBe(expectedBasicAuth())
        expect(JSON.parse(String(calls[0]!.init?.body))).toEqual({
            title: 'Hello WordPress',
            content:
                '<h1>Hello</h1>\n<p>First <strong>post</strong> with a <a href="https://example.test">link</a>.</p>\n<ul>\n<li>One</li>\n<li>Two</li>\n</ul>',
            status: 'draft',
            excerpt: 'A short hello.',
            slug: 'hello-wordpress',
        })
    })

    it('defaults to publish and escapes raw HTML in the body', async () => {
        const { calls, fetcher } = recordingFetcher([
            Response.json({ id: 9, link: 'https://blog.example.test/plain/' }, { status: 201 }),
        ])
        const publisher = createWordPressPublisher({ fetcher })

        const outcome = await publisher.publishPost({
            siteUrl: SITE_URL,
            username: USERNAME,
            applicationPassword: APPLICATION_PASSWORD,
            title: 'Plain',
            bodyText: 'Text with <script>alert(1)</script> and `code <x>` inside.',
        })

        expect(outcome).toEqual({
            type: 'published',
            externalId: '9',
            externalUrl: 'https://blog.example.test/plain/',
        })
        const body = JSON.parse(String(calls[0]!.init?.body)) as {
            status: string
            content: string
        }
        expect(body.status).toBe('publish')
        expect(body.content).toContain('&lt;script&gt;')
        expect(body.content).not.toContain('<script>')
        expect(body.content).toContain('<code>code &lt;x&gt;</code>')
    })

    it('rejects invalid slug and excerpt before any request', async () => {
        const { calls, fetcher } = recordingFetcher([])
        const publisher = createWordPressPublisher({ fetcher })
        const base = {
            siteUrl: SITE_URL,
            username: USERNAME,
            applicationPassword: APPLICATION_PASSWORD,
            title: 'Title',
            bodyText: 'Body',
        }

        expect(await publisher.publishPost({ ...base, slug: 'Not A Slug' })).toMatchObject({
            type: 'permanent_failure',
            code: 'invalid_input',
        })
        expect(await publisher.publishPost({ ...base, excerpt: '   ' })).toMatchObject({
            type: 'permanent_failure',
            code: 'invalid_input',
        })
        expect(calls).toHaveLength(0)
    })
})

describe('WordPress error classification', () => {
    const verifyInput = {
        siteUrl: SITE_URL,
        username: USERNAME,
        applicationPassword: APPLICATION_PASSWORD,
    }
    const publishInput = {
        ...verifyInput,
        title: 'Title',
        bodyText: 'Body text',
    }

    it('maps 401 to authentication_required and 403 to forbidden without conflating them', async () => {
        const unauthorized = createWordPressPublisher({
            fetcher: recordingFetcher([wpError(401, 'rest_not_logged_in')]).fetcher,
        })
        expect(await unauthorized.verifySite(verifyInput)).toMatchObject({
            kind: 'failure',
            outcome: { type: 'permanent_failure', code: 'authentication_required' },
        })

        const forbidden = createWordPressPublisher({
            fetcher: recordingFetcher([wpError(403, 'rest_cannot_create')]).fetcher,
        })
        expect(await forbidden.publishPost(publishInput)).toMatchObject({
            type: 'permanent_failure',
            code: 'forbidden',
        })
    })

    it('maps 400 and 413 to invalid_request, 404 to site_unreachable, 429 to rate_limited and redirects away from credentials', async () => {
        const badRequest = createWordPressPublisher({
            fetcher: recordingFetcher([wpError(400)]).fetcher,
        })
        expect(await badRequest.publishPost(publishInput)).toMatchObject({
            type: 'permanent_failure',
            code: 'invalid_request',
        })

        const oversized = createWordPressPublisher({
            fetcher: recordingFetcher([wpError(413)]).fetcher,
        })
        expect(await oversized.publishPost(publishInput)).toMatchObject({
            type: 'permanent_failure',
            code: 'invalid_request',
        })

        const unreachableVerify = createWordPressPublisher({
            fetcher: recordingFetcher([wpError(404, 'rest_no_route')]).fetcher,
        })
        expect(await unreachableVerify.verifySite(verifyInput)).toMatchObject({
            kind: 'failure',
            outcome: { type: 'permanent_failure', code: 'site_unreachable' },
        })

        const unreachablePublish = createWordPressPublisher({
            fetcher: recordingFetcher([wpError(404, 'rest_no_route')]).fetcher,
        })
        expect(await unreachablePublish.publishPost(publishInput)).toMatchObject({
            type: 'permanent_failure',
            code: 'site_unreachable',
        })

        const limited = createWordPressPublisher({
            fetcher: recordingFetcher([wpError(429)]).fetcher,
        })
        expect(await limited.publishPost(publishInput)).toMatchObject({
            type: 'retryable_failure',
            code: 'rate_limited',
        })

        const redirectedVerify = createWordPressPublisher({
            fetcher: recordingFetcher([new Response(null, { status: 302 })]).fetcher,
        })
        expect(await redirectedVerify.verifySite(verifyInput)).toMatchObject({
            kind: 'failure',
            outcome: { type: 'retryable_failure', code: 'provider_failure' },
        })

        const redirectedPublish = createWordPressPublisher({
            fetcher: recordingFetcher([new Response(null, { status: 302 })]).fetcher,
        })
        expect(await redirectedPublish.publishPost(publishInput)).toMatchObject({
            type: 'permanent_failure',
            code: 'invalid_request',
        })
    })

    it('treats publish-time 5xx, network failures and timeouts as ambiguous', async () => {
        const serverError = createWordPressPublisher({
            fetcher: recordingFetcher([wpError(500)]).fetcher,
        })
        expect(await serverError.publishPost(publishInput)).toMatchObject({
            type: 'ambiguous',
            code: 'provider_failure',
        })
        expect(await serverError.verifySite(verifyInput)).toMatchObject({
            kind: 'failure',
            outcome: { type: 'retryable_failure', code: 'provider_failure' },
        })

        const networkDown = createWordPressPublisher({
            fetcher: async () => {
                throw new TypeError('fetch failed')
            },
        })
        expect(await networkDown.publishPost(publishInput)).toMatchObject({
            type: 'ambiguous',
            code: 'network_failure',
        })

        const timedOut = createWordPressPublisher({
            fetcher: async () => {
                throw new DOMException('The operation was aborted', 'AbortError')
            },
        })
        expect(await timedOut.publishPost(publishInput)).toMatchObject({
            type: 'ambiguous',
            code: 'provider_timeout',
        })

        const bunTimedOut = createWordPressPublisher({
            fetcher: async () => {
                const error = new Error('The operation was aborted')
                error.name = 'AbortError'
                throw error
            },
        })
        expect(await bunTimedOut.publishPost(publishInput)).toMatchObject({
            type: 'ambiguous',
            code: 'provider_timeout',
        })
    })

    it('protects link URLs containing underscores from emphasis conversion', async () => {
        const { calls, fetcher } = recordingFetcher([
            Response.json({ id: 21, link: 'https://blog.example.test/linked/' }, { status: 201 }),
        ])
        const publisher = createWordPressPublisher({ fetcher })

        const outcome = await publisher.publishPost({
            siteUrl: SITE_URL,
            username: USERNAME,
            applicationPassword: APPLICATION_PASSWORD,
            title: 'Linked',
            bodyText: 'See [the guide](https://example.com/_a_b_) for _details_.',
        })

        expect(outcome).toEqual({
            type: 'published',
            externalId: '21',
            externalUrl: 'https://blog.example.test/linked/',
        })
        const body = JSON.parse(String(calls[0]!.init?.body)) as { content: string }
        expect(body.content).toBe(
            '<p>See <a href="https://example.com/_a_b_">the guide</a> for <em>details</em>.</p>'
        )
    })

    it('treats missing post id or link in a publish response as ambiguous', async () => {
        const noId = createWordPressPublisher({
            fetcher: recordingFetcher([
                Response.json({ link: 'https://blog.example.test/x/' }, { status: 201 }),
            ]).fetcher,
        })
        expect(await noId.publishPost(publishInput)).toMatchObject({
            type: 'ambiguous',
            code: 'missing_post_id',
        })

        const noLink = createWordPressPublisher({
            fetcher: recordingFetcher([Response.json({ id: 55 }, { status: 201 })]).fetcher,
        })
        expect(await noLink.publishPost(publishInput)).toMatchObject({
            type: 'ambiguous',
            code: 'unexpected_response',
        })
    })

    it('never includes credentials in failure messages', async () => {
        const publisher = createWordPressPublisher({
            fetcher: recordingFetcher([wpError(401, 'rest_not_logged_in')]).fetcher,
        })
        const result = await publisher.verifySite(verifyInput)
        if (result.kind !== 'failure') throw new Error('Expected a failure outcome')
        expect(result.outcome.errorMessage).not.toContain(APPLICATION_PASSWORD)
        expect(result.outcome.errorMessage).not.toContain(USERNAME)
    })
})
