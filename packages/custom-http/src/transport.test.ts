import { describe, expect, test } from 'bun:test'
import { createHmac } from 'node:crypto'

import type {
    CustomHttpDeliveryInput,
    CustomHttpMediaDescriptor,
    CustomHttpRequest,
    CustomHttpRequester,
    CustomHttpResponse,
} from './contract'
import { createCustomHttpTransport } from './transport'

const endpointResolver = async () => [{ address: '8.8.8.8', family: 4 as const }]
const secret = 'a'.repeat(32)

const context = {
    deliveryId: 'delivery-1',
    jobId: 'job-1',
    projectId: 'project-1',
    publicationId: 'publication-1',
    channelId: 'channel-1',
    channelName: 'Announcements',
    scheduledAt: 1_756_000_000_000,
    attempt: 1,
    externalAccountId: 'account-1',
    deliveredAt: 1_756_000_001_000,
} as const

function createInput(
    execution: CustomHttpDeliveryInput['execution'],
    overrides: Partial<CustomHttpDeliveryInput> = {}
): CustomHttpDeliveryInput {
    return {
        execution,
        content: { body: 'Hello from Postdot', slug: 'hello', media: [] },
        context,
        media: [],
        connection: {
            endpointUrl: 'https://receiver.example.test',
            authentication: { kind: 'none' },
            secret,
        },
        ...overrides,
    }
}

async function readBody(request: CustomHttpRequest): Promise<string> {
    if (request.body === null) return ''
    const chunks: Uint8Array[] = []
    await request.body.write(async chunk => {
        chunks.push(new Uint8Array(chunk))
    })
    const length = chunks.reduce((total, chunk) => total + chunk.byteLength, 0)
    const bytes = new Uint8Array(length)
    let offset = 0
    for (const chunk of chunks) {
        bytes.set(chunk, offset)
        offset += chunk.byteLength
    }
    return new TextDecoder().decode(bytes)
}

function createRequester(
    response: CustomHttpResponse = {
        status: 202,
        headers: {},
        body: '',
        bodyTruncated: false,
    }
): { readonly requester: CustomHttpRequester; readonly requests: CustomHttpRequest[] } {
    const requests: CustomHttpRequest[] = []
    return {
        requests,
        requester: {
            async request(request) {
                requests.push(request)
                return response
            },
        },
    }
}

describe('custom HTTP transport', () => {
    test('delivers a versioned signed Postdot webhook without internal storage details', async () => {
        const { requester, requests } = createRequester()
        const deliveredAt = 1_756_000_001_234
        const transport = createCustomHttpTransport({
            requester,
            resolveHostname: endpointResolver,
            now: () => deliveredAt,
        })

        const result = await transport.deliver(
            createInput(
                {
                    kind: 'declarative_http',
                    contractId: 'custom-webhook',
                    revision: '1',
                    mode: 'postdot_webhook',
                },
                {
                    content: { body: 'Hello', media: [] },
                    media: [
                        {
                            assetId: 'asset-1',
                            representationId: 'representation-1',
                            contentPath: '/media/0',
                            position: 0,
                            role: null,
                            accessibilityText: 'A diagram',
                            originalFilename: 'diagram.png',
                            contentType: 'image/png',
                            family: 'image',
                            byteSize: 12,
                            sha256: 'sha256:asset',
                            width: 100,
                            height: 80,
                            durationMs: null,
                            storeId: 'local',
                            objectKey: 'private/project/asset',
                        },
                    ],
                }
            )
        )

        expect(result).toEqual({ type: 'published' })
        expect(requests).toHaveLength(1)
        const request = requests[0]!
        const body = await readBody(request)
        const timestamp = Math.floor(deliveredAt / 1000).toString()
        const expectedSignature = createHmac('sha256', secret)
            .update(`${timestamp}.${body}`)
            .digest('hex')
        expect(request.method).toBe('POST')
        expect(request.headers['x-postdot-signature']).toBe(`sha256=${expectedSignature}`)
        expect(request.headers['x-postdot-timestamp']).toBe(timestamp)
        expect(JSON.parse(body)).toEqual(
            expect.objectContaining({
                event: 'publication.delivery',
                webhookVersion: '1',
                deliveryId: 'delivery-1',
                media: [
                    expect.objectContaining({
                        assetId: 'asset-1',
                        originalFilename: 'diagram.png',
                    }),
                ],
            })
        )
        expect(body).not.toContain('objectKey')
        expect(body).not.toContain(secret)
    })

    test('maps content, context and media URLs into one JSON request', async () => {
        const { requester, requests } = createRequester({
            status: 201,
            headers: {},
            body: JSON.stringify({ id: 'remote-1', url: 'https://receiver.example.test/1' }),
            bodyTruncated: false,
        })
        const transport = createCustomHttpTransport({
            requester,
            resolveHostname: endpointResolver,
            now: () => context.deliveredAt,
        })
        const media = createMedia()

        const result = await transport.deliver(
            createInput(
                {
                    kind: 'declarative_http',
                    contractId: 'custom-json',
                    revision: '1',
                    mode: 'mapped_http',
                    request: {
                        method: 'POST',
                        path: ['publish', { kind: 'content', pointer: '/slug' }],
                        query: {
                            delivery: { kind: 'context', pointer: '/deliveryId' },
                        },
                        headers: {
                            'x-client': { kind: 'literal', value: 'postdot-test' },
                        },
                        body: {
                            kind: 'json',
                            value: {
                                kind: 'object',
                                properties: {
                                    text: { kind: 'content', pointer: '/body' },
                                    publication: { kind: 'context', pointer: '/publicationId' },
                                    mediaUrls: { kind: 'media_urls', pointer: '/media' },
                                },
                            },
                        },
                        idempotencyHeader: 'x-idempotency-key',
                        response: {
                            successStatuses: [201],
                            retryableStatuses: [429],
                            rejectedStatuses: [400],
                            ambiguousStatuses: [500],
                            externalIdPointer: '/id',
                            externalUrlPointer: '/url',
                        },
                    },
                },
                {
                    media: [media],
                    resolveMediaUrl: current =>
                        current.assetId === media.assetId
                            ? 'https://cdn.example.test/media-1'
                            : null,
                }
            )
        )

        expect(result).toEqual({
            type: 'published',
            externalId: 'remote-1',
            externalUrl: 'https://receiver.example.test/1',
        })
        const request = requests[0]!
        expect(request.url.toString()).toBe(
            'https://receiver.example.test/publish/hello?delivery=delivery-1'
        )
        expect(request.headers['x-idempotency-key']).toBe('delivery-1')
        expect(JSON.parse(await readBody(request))).toEqual({
            text: 'Hello from Postdot',
            publication: 'publication-1',
            mediaUrls: ['https://cdn.example.test/media-1'],
        })
    })

    test('places a path-authenticated secret in one encoded URL segment', async () => {
        const { requester, requests } = createRequester()
        const pathSecret = 'path-secret/with?reserved-characters-123456789'
        const transport = createCustomHttpTransport({
            requester,
            resolveHostname: endpointResolver,
            now: () => context.deliveredAt,
        })

        const result = await transport.deliver(
            createInput(
                {
                    kind: 'declarative_http',
                    contractId: 'custom-path',
                    revision: '1',
                    mode: 'mapped_http',
                    request: {
                        method: 'POST',
                        path: ['hooks', { kind: 'secret' }, 'publish'],
                        response: {
                            successStatuses: [202],
                            retryableStatuses: [429],
                            rejectedStatuses: [400],
                            ambiguousStatuses: [500],
                        },
                    },
                },
                {
                    connection: {
                        endpointUrl: 'https://receiver.example.test',
                        authentication: { kind: 'path' },
                        secret: pathSecret,
                    },
                }
            )
        )

        expect(result).toEqual({ type: 'published' })
        const request = requests[0]!
        expect(request.sensitivePath).toBe(true)
        expect(request.url.pathname).toBe(
            '/hooks/path-secret%2Fwith%3Freserved-characters-123456789/publish'
        )
        expect(request.headers.authorization).toBeUndefined()
        expect(request.headers['content-type']).toBeUndefined()
    })

    test('fails closed before dispatch when path authentication has no secret segment', async () => {
        const { requester, requests } = createRequester()
        const transport = createCustomHttpTransport({
            requester,
            resolveHostname: endpointResolver,
            now: () => context.deliveredAt,
        })

        const result = await transport.deliver(
            createInput(
                {
                    kind: 'declarative_http',
                    contractId: 'custom-path',
                    revision: '1',
                    mode: 'mapped_http',
                    request: {
                        method: 'POST',
                        path: ['hooks'],
                        response: {
                            successStatuses: [202],
                            retryableStatuses: [429],
                            rejectedStatuses: [400],
                            ambiguousStatuses: [500],
                        },
                    },
                },
                {
                    connection: {
                        endpointUrl: 'https://receiver.example.test',
                        authentication: { kind: 'path' },
                        secret,
                    },
                }
            )
        )

        expect(result).toMatchObject({ type: 'permanent_failure' })
        expect(requests).toHaveLength(0)
    })

    test('does not persist an encoded path secret echoed by the receiver', async () => {
        const pathSecret = 'path-secret/with?reserved-characters-123456789'
        const { requester, requests } = createRequester({
            status: 201,
            headers: {},
            body: JSON.stringify({
                url: `https://receiver.example.test/posts/${encodeURIComponent(pathSecret)}`,
            }),
            bodyTruncated: false,
        })
        const transport = createCustomHttpTransport({
            requester,
            resolveHostname: endpointResolver,
            now: () => context.deliveredAt,
        })

        const result = await transport.deliver(
            createInput(
                {
                    kind: 'declarative_http',
                    contractId: 'custom-path',
                    revision: '1',
                    mode: 'mapped_http',
                    request: {
                        method: 'POST',
                        path: ['hooks', { kind: 'secret' }, 'publish'],
                        response: {
                            successStatuses: [201],
                            retryableStatuses: [429],
                            rejectedStatuses: [400],
                            ambiguousStatuses: [500],
                            externalUrlPointer: '/url',
                        },
                    },
                },
                {
                    connection: {
                        endpointUrl: 'https://receiver.example.test',
                        authentication: { kind: 'path' },
                        secret: pathSecret,
                    },
                }
            )
        )

        expect(result).toMatchObject({ type: 'ambiguous' })
        expect(JSON.stringify(result)).not.toContain(pathSecret)
        expect(JSON.stringify(result)).not.toContain(encodeURIComponent(pathSecret))
        expect(requests).toHaveLength(1)
    })

    test('streams mapped multipart media and classifies retryable responses', async () => {
        const { requester, requests } = createRequester({
            status: 429,
            headers: {},
            body: 'slow down',
            bodyTruncated: false,
        })
        const transport = createCustomHttpTransport({
            requester,
            resolveHostname: endpointResolver,
            now: () => context.deliveredAt,
        })
        const media = createMedia()

        const result = await transport.deliver(
            createInput(
                {
                    kind: 'declarative_http',
                    contractId: 'custom-multipart',
                    revision: '1',
                    mode: 'mapped_http',
                    request: {
                        method: 'POST',
                        path: ['upload'],
                        body: {
                            kind: 'multipart',
                            fields: { caption: { kind: 'content', pointer: '/body' } },
                            media: [{ fieldName: 'file', pointer: '/media' }],
                        },
                        response: {
                            successStatuses: [200],
                            retryableStatuses: [429],
                            rejectedStatuses: [400],
                            ambiguousStatuses: [500],
                        },
                    },
                },
                {
                    media: [media],
                    mediaReader: {
                        async open() {
                            return {
                                size: media.byteSize,
                                contentType: media.contentType,
                                sha256: media.sha256,
                                stream: new ReadableStream({
                                    start(controller) {
                                        controller.enqueue(new TextEncoder().encode('image-bytes'))
                                        controller.close()
                                    },
                                }),
                            }
                        },
                    },
                }
            )
        )

        expect(result.type).toBe('retryable_failure')
        const body = await readBody(requests[0]!)
        expect(body).toContain('name="caption"')
        expect(body).toContain('name="file"')
        expect(body).toContain('image-bytes')
    })
})

function createMedia(): CustomHttpMediaDescriptor {
    return {
        assetId: 'asset-1',
        representationId: 'representation-1',
        contentPath: '/media/0',
        position: 0,
        role: null,
        accessibilityText: null,
        originalFilename: 'image.png',
        contentType: 'image/png',
        family: 'image',
        byteSize: 11,
        sha256: 'sha256:asset',
        width: 100,
        height: 80,
        durationMs: null,
        storeId: 'local',
        objectKey: 'private/project/asset',
    }
}

describe('custom HTTP retraction', () => {
    const input = {
        ...createInput({
            kind: 'declarative_http',
            contractId: 'custom-webhook',
            revision: '1',
            mode: 'postdot_webhook',
            retraction: true,
        }),
        ...context,
        externalId: null,
        signal: new AbortController().signal,
        onEffectStart: async () => true,
    }

    test('signs the retraction with a stable delivery ID and the original publication ID', async () => {
        const { requester, requests } = createRequester({
            status: 204,
            headers: {},
            body: '',
            bodyTruncated: false,
        })
        const transport = createCustomHttpTransport({
            requester,
            resolveHostname: endpointResolver,
        })
        expect(await transport.retract(input)).toEqual({ type: 'removed' })
        expect(await transport.retract(input)).toEqual({ type: 'removed' })
        for (const request of requests) {
            const body = await readBody(request)
            expect(request.method).toBe('POST')
            expect(request.headers['x-postdot-event']).toBe('publication.retraction')
            expect(request.headers['x-postdot-delivery-id']).toBe('publication-1:retraction')
            const timestamp = request.headers['x-postdot-timestamp']
            const digest = createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex')
            expect(request.headers['x-postdot-signature']).toBe(`sha256=${digest}`)
            expect(JSON.parse(body)).toEqual({
                event: 'publication.retraction',
                webhookVersion: '1',
                deliveryId: 'publication-1:retraction',
                publication: { id: 'publication-1', projectId: 'project-1', externalId: null },
                channel: { id: 'channel-1' },
            })
        }
    })

    test('uses the pinned endpoint, configured mapping and the connection authentication', async () => {
        const { requester, requests } = createRequester({
            status: 204,
            headers: {},
            body: '',
            bodyTruncated: false,
        })
        const transport = createCustomHttpTransport({
            requester,
            resolveHostname: endpointResolver,
        })
        const response = {
            successStatuses: [204],
            retryableStatuses: [429],
            rejectedStatuses: [400],
            ambiguousStatuses: [500],
        }
        expect(
            await transport.retract({
                ...input,
                externalId: 'item/123',
                connection: { ...input.connection, authentication: { kind: 'bearer' } },
                execution: {
                    ...input.execution,
                    mode: 'mapped_http',
                    request: { method: 'POST', path: ['items'], response },
                    retraction: {
                        method: 'DELETE',
                        path: ['items', { kind: 'content', pointer: '/externalId' }],
                        idempotencyHeader: 'idempotency-key',
                        response,
                    },
                },
            })
        ).toEqual({ type: 'removed' })
        expect(requests[0]).toMatchObject({
            method: 'DELETE',
            address: { address: '8.8.8.8', family: 4 },
            headers: {
                authorization: `Bearer ${secret}`,
                'idempotency-key': 'publication-1:retraction',
            },
        })
        expect(requests[0]?.url.href).toBe('https://receiver.example.test/items/item%2F123')
    })

    test.each([
        [410, { type: 'removed', alreadyGone: true }],
        [401, { type: 'permanent_failure', code: 'authentication_required' }],
        [504, { type: 'ambiguous', code: 'provider_timeout' }],
        [302, { type: 'ambiguous', code: 'unexpected_response' }],
    ])('classifies retraction HTTP %i', async (status, outcome) => {
        const { requester } = createRequester({
            status,
            headers: {},
            body: secret,
            bodyTruncated: false,
        })
        const transport = createCustomHttpTransport({
            requester,
            resolveHostname: endpointResolver,
        })
        const result = await transport.retract(input)
        expect(result).toMatchObject(outcome)
        expect(JSON.stringify(result)).not.toContain(secret)
    })

    test('keeps a network timeout after admission uncertain', async () => {
        const transport = createCustomHttpTransport({
            requester: {
                async request() {
                    throw new DOMException('Timed out', 'TimeoutError')
                },
            },
            resolveHostname: endpointResolver,
        })
        expect(await transport.retract(input)).toMatchObject({
            type: 'ambiguous',
            code: 'provider_timeout',
        })
    })

    test('refuses disabled or invalid configurations, denied destinations and stale claims', async () => {
        const { requester, requests } = createRequester()
        const transport = createCustomHttpTransport({
            requester,
            resolveHostname: endpointResolver,
        })
        expect(
            await transport.retract({
                ...input,
                execution: { ...input.execution, retraction: undefined },
            })
        ).toMatchObject({ type: 'permanent_failure', code: 'unsupported' })
        expect(
            await transport.retract({
                ...input,
                connection: { ...input.connection, endpointUrl: 'http://127.0.0.1' },
            })
        ).toMatchObject({ type: 'permanent_failure', code: 'invalid_request' })
        expect(
            await transport.retract({
                ...input,
                onEffectStart: async () => false,
            })
        ).toMatchObject({ type: 'permanent_failure', code: 'invalid_request' })
        expect(requests).toEqual([])
    })

    test('preserves endpoint base paths for webhook and mapped HTTP deliveries', async () => {
        const { requester, requests } = createRequester({
            status: 200,
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ id: 'remote-1' }),
            bodyTruncated: false,
        })
        const transport = createCustomHttpTransport({
            requester,
            resolveHostname: endpointResolver,
        })

        const webhookResult = await transport.deliver(
            createInput(
                {
                    kind: 'declarative_http',
                    contractId: 'custom-webhook',
                    revision: '1',
                    mode: 'postdot_webhook',
                },
                {
                    connection: {
                        endpointUrl: 'https://receiver.example.test/social/',
                        authentication: { kind: 'none' },
                        secret,
                    },
                }
            )
        )
        expect(webhookResult.type).toBe('published')
        const mappedResult = await transport.deliver(
            createInput(
                {
                    kind: 'declarative_http',
                    contractId: 'custom-mapped',
                    revision: '1',
                    mode: 'mapped_http',
                    request: {
                        method: 'POST',
                        path: ['v1', 'publish'],
                        response: {
                            successStatuses: [200],
                            retryableStatuses: [429],
                            rejectedStatuses: [400],
                            ambiguousStatuses: [500],
                            externalIdPointer: '/id',
                        },
                    },
                },
                {
                    connection: {
                        endpointUrl: 'https://receiver.example.test/social',
                        authentication: { kind: 'none' },
                        secret,
                    },
                }
            )
        )
        expect(mappedResult.type).toBe('published')

        expect(requests.map(request => request.url.href)).toEqual([
            'https://receiver.example.test/social',
            'https://receiver.example.test/social/v1/publish',
        ])
    })
})
