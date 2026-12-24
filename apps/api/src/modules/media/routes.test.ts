import { describe, expect, it } from 'bun:test'
import { createHash } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { createAuth } from '@postdot/auth'
import { createMediaAssetStore } from '@postdot/db'
import { closeTestDatabase, openTestDatabase } from '@postdot/db/testing'
import { createLocalMediaStore, stripImageMetadata, type MediaStore } from '@postdot/media'

import { previewFixturePng } from '../../../../../packages/db/src/image-preview-fixture'
import { createApp } from '../../app'
import { animatedPngWithText, jpegWithGps, pngWithoutEndChunk } from '../../image-metadata-fixture'
import { apiRequestBodyMaxBytes } from '../../request-body'
import { createPublisherRuntime } from '../publishers/runtime'
import { createMediaPublicDelivery } from './public-delivery'

const baseURL = 'http://localhost:3000'
const secret = 'postdot-test-secret-with-at-least-32-characters'
const mediaPublicUrlSecret = 'postdot-media-public-url-secret-with-at-least-32-characters'
const now = 1_800_000_000_000
const publisherEncryptionKey = new Uint8Array(32).fill(9)

async function signUp(app: ReturnType<typeof createApp>): Promise<string> {
    const response = await app.handle(
        new Request(`${baseURL}/api/auth/sign-up/email`, {
            method: 'POST',
            headers: {
                'content-type': 'application/json',
                origin: baseURL,
            },
            body: JSON.stringify({
                email: 'media-operator@postdot.local',
                name: 'Media Operator',
                password: 'correct-horse-battery-staple',
            }),
        })
    )
    expect(response.status).toBe(200)
    const cookie = response.headers.get('set-cookie')?.split(';', 1)[0]
    expect(cookie).toBeDefined()
    return cookie ?? ''
}

async function jsonRequest(
    app: ReturnType<typeof createApp>,
    path: string,
    cookie: string,
    init: RequestInit = {}
) {
    const headers = new Headers(init.headers)
    headers.set('cookie', cookie)
    if (init.body !== undefined) headers.set('content-type', 'application/json')

    return app.handle(
        new Request(`${baseURL}${path}`, {
            ...init,
            headers,
        })
    )
}

describe('media HTTP routes', () => {
    it('executes the authenticated upload, inspection, listing, and deletion flow', async () => {
        const rootDirectory = await mkdtemp(join(tmpdir(), 'postdot-api-media-'))
        const database = (await openTestDatabase()).database
        const publisher = createPublisherRuntime(database, {
            apiOrigin: baseURL,
            webOrigin: 'http://localhost:5173',
            publisherEncryptionKey,
            publisherEncryptionKeyId: 'test-v1',
        })
        const auth = createAuth(database, { baseURL, secret })
        const uploadLimit = apiRequestBodyMaxBytes + 1
        let failNextMediaObjectDelete = false
        const localMediaStore = createLocalMediaStore({
            storeId: 'local-test',
            rootDirectory,
            maxObjectBytes: uploadLimit,
        })
        const mediaStore: MediaStore = {
            storeId: localMediaStore.storeId,
            maxObjectBytes: localMediaStore.maxObjectBytes,
            put: (key, source, options) => localMediaStore.put(key, source, options),
            stat: key => localMediaStore.stat(key),
            open: (key, options) => localMediaStore.open(key, options),
            async delete(key) {
                if (failNextMediaObjectDelete) {
                    failNextMediaObjectDelete = false
                    throw new Error('Temporary object-store failure')
                }
                await localMediaStore.delete(key)
            },
        }
        const media = createMediaAssetStore(database, mediaStore, {
            now: () => now,
            createId: (() => {
                let value = 0
                return () => `media-id-${++value}`
            })(),
            deletionGracePeriodMs: 60_000,
            maxSourceBytes: uploadLimit * 3 + 1024,
        })
        const app = createApp({
            auth,
            database,
            publisher,
            media,
            mediaPublicDelivery: createMediaPublicDelivery({
                baseURL,
                signingSecret: mediaPublicUrlSecret,
                now: () => now,
            }),
            manualStore: { now: () => now },
        })

        try {
            const unauthorizedResponse = await app.handle(
                new Request(`${baseURL}/api/projects/project-id/media`)
            )
            expect(unauthorizedResponse.status).toBe(401)

            const cookie = await signUp(app)
            const projectResponse = await jsonRequest(app, '/api/projects', cookie, {
                method: 'POST',
                body: JSON.stringify({ name: 'Media Project' }),
            })
            expect(projectResponse.status).toBe(201)
            const projectBody = (await projectResponse.json()) as { project: { id: string } }

            const uploadPolicyResponse = await jsonRequest(
                app,
                `/api/projects/${projectBody.project.id}/media/upload-policy`,
                cookie
            )
            expect(uploadPolicyResponse.status).toBe(200)
            expect(await uploadPolicyResponse.json()).toEqual({
                allowedContentTypes: ['image/png', 'image/jpeg', 'image/webp', 'video/mp4'],
                maxFileSize: uploadLimit,
            })

            const mediaSourcesResponse = await jsonRequest(
                app,
                `/api/projects/${projectBody.project.id}/media/sources`,
                cookie
            )
            expect(mediaSourcesResponse.status).toBe(200)
            expect(await mediaSourcesResponse.json()).toEqual({
                sources: [
                    {
                        id: 'device',
                        transfer: 'browser',
                        requiresAuthentication: false,
                    },
                    {
                        id: 'webcam',
                        transfer: 'browser',
                        requiresAuthentication: false,
                    },
                ],
            })

            const disabledUrlImportResponse = await jsonRequest(
                app,
                `/api/projects/${projectBody.project.id}/media/imports/url`,
                cookie,
                {
                    method: 'POST',
                    body: JSON.stringify({ url: 'https://images.example/cover.png' }),
                }
            )
            expect(disabledUrlImportResponse.status).toBe(404)

            const bytes = previewFixturePng(4, 3)
            const reserveResponse = await jsonRequest(
                app,
                `/api/projects/${projectBody.project.id}/media/uploads`,
                cookie,
                {
                    method: 'POST',
                    body: JSON.stringify({
                        originalFilename: 'cover.png',
                        defaultAccessibilityText: 'Postdot cover',
                        expectedSize: bytes.byteLength,
                        contentType: 'text/plain',
                    }),
                }
            )
            expect(reserveResponse.status).toBe(201)
            const reservationBody = (await reserveResponse.json()) as {
                asset: { id: string; state: string }
                representation: { id: string; state: string }
                intent: { id: string; state: string }
                upload: {
                    intentId: string
                    storeId: string
                    maxBytes: number
                    expectedSize: number
                    contentType: string
                }
            }
            expect(reservationBody.asset.state).toBe('reserved')
            expect(reservationBody.representation.state).toBe('reserved')
            expect(reservationBody.intent.state).toBe('pending')
            expect(reservationBody.upload).toEqual({
                intentId: reservationBody.intent.id,
                storeId: 'local-test',
                maxBytes: uploadLimit,
                expectedSize: bytes.byteLength,
                contentType: 'text/plain',
            })
            expect(reservationBody.representation).not.toHaveProperty('objectKey')

            const uploadResponse = await app.handle(
                new Request(
                    `${baseURL}/api/projects/${projectBody.project.id}/media/uploads/${reservationBody.intent.id}`,
                    {
                        method: 'PUT',
                        headers: { cookie, 'content-type': 'image/png' },
                        body: new Blob([bytes], { type: 'image/png' }),
                    }
                )
            )
            expect(uploadResponse.status).toBe(200)
            const uploadBody = (await uploadResponse.json()) as {
                status: string
                media: { representation: { state: string } }
            }
            expect(uploadBody.status).toBe('uploaded')
            expect(uploadBody.media.representation.state).toBe('stored')

            const finalizeResponse = await jsonRequest(
                app,
                `/api/projects/${projectBody.project.id}/media/uploads/${reservationBody.intent.id}/finalize`,
                cookie,
                { method: 'POST' }
            )
            expect(finalizeResponse.status).toBe(200)
            const finalizedBody = (await finalizeResponse.json()) as {
                status: string
                media: {
                    asset: { id: string; state: string }
                    representations: Array<{
                        id: string
                        kind: string
                        state: string
                        detectedFormat: string | null
                        detectedContentType: string | null
                        family: string | null
                        sha256: string | null
                        width: number | null
                        height: number | null
                    }>
                }
            }
            expect(finalizedBody.status).toBe('ready')
            expect(finalizedBody.media.asset).toMatchObject({
                id: reservationBody.asset.id,
                state: 'ready',
            })
            expect(finalizedBody.media.representations).toHaveLength(1)
            const originalRepresentation = finalizedBody.media.representations.find(
                item => item.kind === 'original'
            )!
            expect(originalRepresentation).toMatchObject({
                state: 'ready',
                detectedFormat: 'png',
                detectedContentType: 'image/png',
                family: 'image',
                width: 4,
                height: 3,
            })
            expect(finalizedBody.media.representations[0]).not.toHaveProperty('objectKey')
            // An uploaded asset carries no AI provenance.
            expect(finalizedBody.media.asset).toMatchObject({
                generation: null,
                generationKind: null,
            })
            await database.sql
                .statement(
                    `update media_assets
                     set generation_origin = 'ai-generated',
                         generation_model = 'test-model-1',
                         generation_prompt = 'A red kite over the harbour',
                         generated_at = '2026-06-01T10:00:00.000Z'
                     where id = ?1`
                )
                .run(reservationBody.asset.id)
            const generatedResponse = await jsonRequest(
                app,
                `/api/projects/${projectBody.project.id}/media/${reservationBody.asset.id}`,
                cookie
            )
            expect(generatedResponse.status).toBe(200)
            expect(await generatedResponse.json()).toMatchObject({
                asset: {
                    id: reservationBody.asset.id,
                    generationKind: 'ai',
                    generation: {
                        origin: 'ai-generated',
                        model: 'test-model-1',
                        prompt: 'A red kite over the harbour',
                        generatedAt: '2026-06-01T10:00:00.000Z',
                    },
                },
            })

            const contentResponse = await jsonRequest(
                app,
                `/api/projects/${projectBody.project.id}/media/${reservationBody.asset.id}/content`,
                cookie
            )
            expect(contentResponse.status).toBe(200)
            expect(contentResponse.headers.get('content-type')).toBe('image/png')
            expect(contentResponse.headers.get('content-length')).toBe(String(bytes.byteLength))
            expect(contentResponse.headers.get('cache-control')).toBe('private, no-store')
            expect(contentResponse.headers.get('etag')).toBe(`"${originalRepresentation.sha256}"`)
            expect(Array.from(new Uint8Array(await contentResponse.arrayBuffer()))).toEqual(
                Array.from(bytes)
            )

            const previewResponse = await jsonRequest(
                app,
                `/api/projects/${projectBody.project.id}/media/${reservationBody.asset.id}/content?variant=thumbnail`,
                cookie
            )
            expect(previewResponse.status).toBe(200)
            expect(previewResponse.headers.get('content-type')).toBe('image/webp')
            const previewBytes = new Uint8Array(await previewResponse.arrayBuffer())
            expect((await new Bun.Image(previewBytes).metadata()).width).toBe(4)
            const previewRange = await app.handle(
                new Request(
                    `${baseURL}/api/projects/${projectBody.project.id}/media/${reservationBody.asset.id}/content?variant=thumbnail`,
                    { headers: { cookie, range: 'bytes=2-5' } }
                )
            )
            expect(previewRange.status).toBe(206)
            expect(new Uint8Array(await previewRange.arrayBuffer())).toEqual(
                previewBytes.slice(2, 6)
            )
            expect(
                (
                    await app.handle(
                        new Request(
                            `${baseURL}/api/projects/${projectBody.project.id}/media/${reservationBody.asset.id}/content?variant=thumbnail`
                        )
                    )
                ).status
            ).toBe(401)

            for (const [range, expectedStatus, expectedBytes] of [
                ['bytes=2-5', 206, bytes.slice(2, 6)],
                ['bytes=-4', 206, bytes.slice(-4)],
                ['bytes=99999-', 416, new Uint8Array(0)],
            ] as const) {
                const response = await app.handle(
                    new Request(
                        `${baseURL}/api/projects/${projectBody.project.id}/media/${reservationBody.asset.id}/content`,
                        { headers: { cookie, range } }
                    )
                )
                expect(response.status).toBe(expectedStatus)
                expect(new Uint8Array(await response.arrayBuffer())).toEqual(expectedBytes)
                expect(response.headers.get('content-range')).not.toBeNull()
            }

            const publicMediaDelivery = createMediaPublicDelivery({
                baseURL,
                signingSecret: mediaPublicUrlSecret,
                now: () => now,
            })
            const publicUrl = publicMediaDelivery.createUrl({
                projectId: projectBody.project.id,
                assetId: reservationBody.asset.id,
                representationId: finalizedBody.media.representations[0]!.id,
            })
            const publicResponse = await app.handle(new Request(publicUrl))
            expect(publicResponse.status).toBe(200)
            expect(publicResponse.headers.get('cache-control')).toBe('private, no-store')
            expect(publicResponse.headers.get('referrer-policy')).toBe('no-referrer')
            expect(publicResponse.headers.get('x-content-type-options')).toBe('nosniff')
            expect(Array.from(new Uint8Array(await publicResponse.arrayBuffer()))).toEqual(
                Array.from(bytes)
            )

            const tamperedPublicUrl = publicUrl.replace(/.$/, publicUrl.endsWith('a') ? 'b' : 'a')
            expect((await app.handle(new Request(tamperedPublicUrl))).status).toBe(404)

            const listResponse = await jsonRequest(
                app,
                `/api/projects/${projectBody.project.id}/media?limit=1&search=cover&sort=name_asc&family=image&date=all`,
                cookie
            )
            expect(listResponse.status).toBe(200)
            expect(await listResponse.json()).toMatchObject({
                media: [
                    {
                        asset: { id: reservationBody.asset.id, state: 'ready' },
                        representations: expect.any(Array),
                    },
                ],
                nextCursor: null,
                total: 1,
            })

            const getResponse = await jsonRequest(
                app,
                `/api/projects/${projectBody.project.id}/media/${reservationBody.asset.id}`,
                cookie
            )
            expect(getResponse.status).toBe(200)
            expect(await getResponse.json()).toMatchObject({
                asset: { id: reservationBody.asset.id, state: 'ready' },
            })

            const batchReserveResponse = await jsonRequest(
                app,
                `/api/projects/${projectBody.project.id}/media/uploads`,
                cookie,
                {
                    method: 'POST',
                    body: JSON.stringify({ originalFilename: 'batch.png' }),
                }
            )
            expect(batchReserveResponse.status).toBe(201)
            const batchReservationBody = (await batchReserveResponse.json()) as {
                asset: { id: string }
            }
            const batchDeleteResponse = await jsonRequest(
                app,
                `/api/projects/${projectBody.project.id}/media/deletion-requests`,
                cookie,
                {
                    method: 'POST',
                    body: JSON.stringify({
                        assetIds: [
                            batchReservationBody.asset.id,
                            batchReservationBody.asset.id,
                            'missing-media',
                        ],
                    }),
                }
            )
            expect(batchDeleteResponse.status).toBe(200)
            expect(await batchDeleteResponse.json()).toEqual({
                deletions: [
                    { assetId: batchReservationBody.asset.id, status: 'deletion_requested' },
                    { assetId: 'missing-media', status: 'not_found' },
                ],
            })

            const usageResponse = await jsonRequest(
                app,
                `/api/projects/${projectBody.project.id}/media/${reservationBody.asset.id}/usage`,
                cookie
            )
            expect(usageResponse.status).toBe(200)
            expect(await usageResponse.json()).toEqual({
                assetId: reservationBody.asset.id,
                active: [],
                history: [],
                designs: [],
                auditEventCount: 0,
            })

            const deleteResponse = await jsonRequest(
                app,
                `/api/projects/${projectBody.project.id}/media/${reservationBody.asset.id}`,
                cookie,
                { method: 'DELETE' }
            )
            expect(deleteResponse.status).toBe(202)
            expect(await deleteResponse.json()).toMatchObject({
                status: 'deletion_requested',
                media: { asset: { state: 'deletion_requested' } },
            })

            const deferredContentResponse = await jsonRequest(
                app,
                `/api/projects/${projectBody.project.id}/media/${reservationBody.asset.id}/content`,
                cookie
            )
            expect(deferredContentResponse.status).toBe(200)
            expect(Array.from(new Uint8Array(await deferredContentResponse.arrayBuffer()))).toEqual(
                Array.from(bytes)
            )
            const deferredPublicResponse = await app.handle(new Request(publicUrl))
            expect(deferredPublicResponse.status).toBe(200)
            expect(Array.from(new Uint8Array(await deferredPublicResponse.arrayBuffer()))).toEqual(
                Array.from(bytes)
            )

            const deletedMetadataResponse = await jsonRequest(
                app,
                `/api/projects/${projectBody.project.id}/media/${reservationBody.asset.id}`,
                cookie
            )
            expect(deletedMetadataResponse.status).toBe(404)

            const repeatedDeleteResponse = await jsonRequest(
                app,
                `/api/projects/${projectBody.project.id}/media/${reservationBody.asset.id}`,
                cookie,
                { method: 'DELETE' }
            )
            expect(repeatedDeleteResponse.status).toBe(200)

            const trashListResponse = await jsonRequest(
                app,
                `/api/projects/${projectBody.project.id}/media?view=trash&search=cover`,
                cookie
            )
            expect(trashListResponse.status).toBe(200)
            expect(await trashListResponse.json()).toMatchObject({
                media: [
                    {
                        asset: { id: reservationBody.asset.id, state: 'deletion_requested' },
                    },
                ],
                restorableAssetIds: [reservationBody.asset.id],
                total: 1,
                trashCount: 2,
                retentionMs: 60_000,
            })

            const restoreResponse = await jsonRequest(
                app,
                `/api/projects/${projectBody.project.id}/media/${reservationBody.asset.id}/restore`,
                cookie,
                { method: 'POST' }
            )
            expect(restoreResponse.status).toBe(200)
            expect(await restoreResponse.json()).toMatchObject({
                status: 'restored',
                media: { asset: { id: reservationBody.asset.id, state: 'ready' } },
            })

            const restoredLibraryResponse = await jsonRequest(
                app,
                `/api/projects/${projectBody.project.id}/media?search=cover`,
                cookie
            )
            expect(restoredLibraryResponse.status).toBe(200)
            expect(await restoredLibraryResponse.json()).toMatchObject({
                media: [{ asset: { id: reservationBody.asset.id, state: 'ready' } }],
                total: 1,
            })

            const deleteAgainResponse = await jsonRequest(
                app,
                `/api/projects/${projectBody.project.id}/media/${reservationBody.asset.id}`,
                cookie,
                { method: 'DELETE' }
            )
            expect(deleteAgainResponse.status).toBe(202)

            failNextMediaObjectDelete = true
            const permanentDeleteResponse = await jsonRequest(
                app,
                `/api/projects/${projectBody.project.id}/media/${reservationBody.asset.id}/permanent`,
                cookie,
                { method: 'POST' }
            )
            expect(permanentDeleteResponse.status).toBe(202)
            expect(await permanentDeleteResponse.json()).toEqual({ status: 'cleanup_pending' })

            const completedPermanentDeleteResponse = await jsonRequest(
                app,
                `/api/projects/${projectBody.project.id}/media/${reservationBody.asset.id}/permanent`,
                cookie,
                { method: 'POST' }
            )
            expect(completedPermanentDeleteResponse.status).toBe(200)
            expect(await completedPermanentDeleteResponse.json()).toEqual({ status: 'deleted' })

            const permanentlyDeletedContentResponse = await jsonRequest(
                app,
                `/api/projects/${projectBody.project.id}/media/${reservationBody.asset.id}/content`,
                cookie
            )
            expect(permanentlyDeletedContentResponse.status).toBe(404)

            const permanentlyDeletedTrashResponse = await jsonRequest(
                app,
                `/api/projects/${projectBody.project.id}/media?view=trash&search=cover`,
                cookie
            )
            expect(permanentlyDeletedTrashResponse.status).toBe(200)
            expect(await permanentlyDeletedTrashResponse.json()).toMatchObject({
                media: [],
                total: 0,
            })

            const mismatchReserveResponse = await jsonRequest(
                app,
                `/api/projects/${projectBody.project.id}/media/uploads`,
                cookie,
                {
                    method: 'POST',
                    body: JSON.stringify({
                        originalFilename: 'mismatch.png',
                        expectedSize: bytes.byteLength + 1,
                    }),
                }
            )
            expect(mismatchReserveResponse.status).toBe(201)
            const mismatchReservation = (await mismatchReserveResponse.json()) as {
                intent: { id: string }
            }
            const mismatchUploadResponse = await app.handle(
                new Request(
                    `${baseURL}/api/projects/${projectBody.project.id}/media/uploads/${mismatchReservation.intent.id}`,
                    {
                        method: 'PUT',
                        headers: { cookie, 'content-type': 'image/png' },
                        body: new Blob([bytes], { type: 'image/png' }),
                    }
                )
            )
            expect(mismatchUploadResponse.status).toBe(400)
            expect(await mismatchUploadResponse.json()).toEqual({
                error: {
                    code: 'size_mismatch',
                    message: 'The media upload does not satisfy the storage constraints',
                },
            })

            for (const [size, expectedStatus] of [
                [uploadLimit, 200],
                [uploadLimit + 1, 413],
            ] as const) {
                const reserve = await jsonRequest(
                    app,
                    `/api/projects/${projectBody.project.id}/media/uploads`,
                    cookie,
                    {
                        method: 'POST',
                        body: JSON.stringify({ originalFilename: 'large.mp4' }),
                    }
                )
                expect(reserve.status).toBe(201)
                const { intent } = (await reserve.json()) as { intent: { id: string } }
                const response = await app.handle(
                    new Request(
                        `${baseURL}/api/projects/${projectBody.project.id}/media/uploads/${intent.id}/`,
                        {
                            method: 'PUT',
                            headers: { cookie, 'content-type': 'application/octet-stream' },
                            body: new ReadableStream({
                                start(controller) {
                                    controller.enqueue(new Uint8Array(size - 1))
                                    controller.enqueue(new Uint8Array(1))
                                    controller.close()
                                },
                            }),
                        }
                    )
                )
                expect(response.status).toBe(expectedStatus)
                expect(await response.json()).toMatchObject(
                    expectedStatus === 200
                        ? { status: 'uploaded' }
                        : { error: { code: 'payload_too_large' } }
                )
            }

            const reserveVideo = () =>
                jsonRequest(app, `/api/projects/${projectBody.project.id}/media/uploads`, cookie, {
                    method: 'POST',
                    body: JSON.stringify({
                        originalFilename: 'clip.mp4',
                        expectedSize: uploadLimit,
                    }),
                })
            expect((await reserveVideo()).status).toBe(201)
            const rejectedVideo = await reserveVideo()
            expect(rejectedVideo.status).toBe(409)
            expect(await rejectedVideo.json()).toMatchObject({
                error: { code: 'media_capacity_exhausted' },
            })
            const unknownSize = await jsonRequest(
                app,
                `/api/projects/${projectBody.project.id}/media/uploads`,
                cookie,
                { method: 'POST', body: JSON.stringify({ originalFilename: 'clip.mp4' }) }
            )
            expect(unknownSize.status).toBe(201)
            const { intent } = (await unknownSize.json()) as {
                intent: { id: string; maxBytes: number }
            }
            expect(intent.maxBytes).toBeLessThan(uploadLimit)
            const refusedBody = await app.handle(
                new Request(
                    `${baseURL}/api/projects/${projectBody.project.id}/media/uploads/${intent.id}`,
                    {
                        method: 'PUT',
                        headers: { cookie, 'content-type': 'application/octet-stream' },
                        body: new Uint8Array(intent.maxBytes + 1),
                    }
                )
            )
            expect(refusedBody.status).toBe(409)
            expect(await refusedBody.json()).toMatchObject({
                error: { code: 'media_capacity_exhausted' },
            })

            // An administrator raises the budget at runtime; the refused upload then fits.
            const settings = await jsonRequest(app, '/api/settings/media', cookie)
            expect(await settings.json()).toEqual({
                maxSourceBytes: uploadLimit * 3 + 1024,
                temporaryVideoRetentionDays: 7,
                drawDesigns: true,
            })
            const saved = await jsonRequest(app, '/api/settings/media', cookie, {
                method: 'PUT',
                body: JSON.stringify({
                    maxSourceBytes: uploadLimit * 6,
                    temporaryVideoRetentionDays: 3,
                }),
            })
            expect(await saved.json()).toEqual({
                maxSourceBytes: uploadLimit * 6,
                temporaryVideoRetentionDays: 3,
                drawDesigns: true,
            })
            expect((await reserveVideo()).status).toBe(201)

            // Lowering the budget below current usage never deletes files; it only refuses new uploads.
            const lowered = await jsonRequest(app, '/api/settings/media', cookie, {
                method: 'PUT',
                body: JSON.stringify({
                    maxSourceBytes: 1,
                    temporaryVideoRetentionDays: 3,
                }),
            })
            expect(lowered.status).toBe(200)
            expect((await reserveVideo()).status).toBe(409)

            // Project video retention is off by default and adjustable by project owners.
            const projectRetention = await jsonRequest(
                app,
                `/api/projects/${projectBody.project.id}/media/retention`,
                cookie
            )
            expect(projectRetention.status).toBe(200)
            expect(await projectRetention.json()).toEqual({
                videoRetentionDays: null,
                defaultRetentionDays: 3,
            })
            const enabledProjectRetention = await jsonRequest(
                app,
                `/api/projects/${projectBody.project.id}/media/retention`,
                cookie,
                {
                    method: 'PUT',
                    body: JSON.stringify({ videoRetentionDays: 10 }),
                }
            )
            expect(enabledProjectRetention.status).toBe(200)
            expect(await enabledProjectRetention.json()).toEqual({
                videoRetentionDays: 10,
                defaultRetentionDays: 3,
            })
            const disabledProjectRetention = await jsonRequest(
                app,
                `/api/projects/${projectBody.project.id}/media/retention`,
                cookie,
                {
                    method: 'PUT',
                    body: JSON.stringify({ videoRetentionDays: null }),
                }
            )
            expect(disabledProjectRetention.status).toBe(200)
            expect(await disabledProjectRetention.json()).toEqual({
                videoRetentionDays: null,
                defaultRetentionDays: 3,
            })
        } finally {
            await closeTestDatabase(database)
            await rm(rootDirectory, { recursive: true, force: true })
        }
    })

    it('persists stripped still and animated images and leaves videos untouched', async () => {
        const rootDirectory = await mkdtemp(join(tmpdir(), 'postdot-api-media-metadata-'))
        const database = (await openTestDatabase()).database
        const publisher = createPublisherRuntime(database, {
            apiOrigin: baseURL,
            webOrigin: 'http://localhost:5173',
            publisherEncryptionKey,
            publisherEncryptionKeyId: 'test-v1',
        })
        const auth = createAuth(database, { baseURL, secret })
        const uploadLimit = apiRequestBodyMaxBytes + 1
        const notes: Array<{ readonly code: string; readonly source: string }> = []
        const media = createMediaAssetStore(
            database,
            createLocalMediaStore({
                storeId: 'local-metadata-test',
                rootDirectory,
                maxObjectBytes: uploadLimit,
            }),
            {
                now: () => now,
                maxSourceBytes: uploadLimit * 6,
                onProcessingFailure: failure =>
                    notes.push({ code: failure.code, source: failure.source }),
            }
        )
        const app = createApp({ auth, database, publisher, media })
        const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')

        try {
            const cookie = await signUp(app)
            const projectResponse = await jsonRequest(app, '/api/projects', cookie, {
                method: 'POST',
                body: JSON.stringify({ name: 'Metadata Project' }),
            })
            expect(projectResponse.status).toBe(201)
            const projectBody = (await projectResponse.json()) as { project: { id: string } }
            const projectPath = `/api/projects/${projectBody.project.id}/media/uploads`

            const upload = async (originalFilename: string, bytes: Uint8Array) => {
                const reserve = await jsonRequest(app, projectPath, cookie, {
                    method: 'POST',
                    body: JSON.stringify({
                        originalFilename,
                        expectedSize: bytes.byteLength,
                    }),
                })
                expect(reserve.status).toBe(201)
                const { intent } = (await reserve.json()) as { intent: { id: string } }
                const put = await app.handle(
                    new Request(`${baseURL}${projectPath}/${intent.id}`, {
                        method: 'PUT',
                        headers: { cookie, 'content-type': 'application/octet-stream' },
                        body: new Uint8Array(bytes),
                    })
                )
                expect(put.status).toBe(200)
                const finalize = await jsonRequest(
                    app,
                    `${projectPath}/${intent.id}/finalize`,
                    cookie,
                    {
                        method: 'POST',
                    }
                )
                const body = (await finalize.json()) as {
                    status: string
                    media: {
                        asset: { state: string; failureCode: string | null }
                        representations: Array<{
                            kind: string
                            sha256: string | null
                            byteSize: number | null
                            width: number | null
                            height: number | null
                            isAnimated: boolean | null
                        }>
                    }
                }
                return {
                    responseStatus: finalize.status,
                    body,
                    original: body.media.representations.find(item => item.kind === 'original')!,
                }
            }

            // A phone photo is stored as the stripper's output, upright, so the
            // APP1 segment and its GPS tags never reach object storage.
            const photo = await jpegWithGps(6)
            const photoResult = await upload('photo.jpg', photo)
            expect(photoResult.responseStatus).toBe(200)
            expect(photoResult.body.status).toBe('ready')
            const cleaned = await stripImageMetadata(photo, 'jpeg')
            expect(photoResult.original.sha256).toBe(sha256(cleaned.bytes))
            expect(photoResult.original.sha256).not.toBe(sha256(photo))
            expect(photoResult.original.byteSize).toBe(cleaned.bytes.byteLength)
            expect(photoResult.original.width).toBe(2)
            expect(photoResult.original.height).toBe(3)

            // Animated images get the lossless strip only: the text chunk
            // carrying the location string goes, the animation chunks and
            // pixels stay, and the stored hash and size describe the
            // stripped bytes that were actually persisted.
            const animated = animatedPngWithText(4, 2)
            const animatedResult = await upload('loop.png', animated)
            expect(animatedResult.body.status).toBe('ready')
            expect(animatedResult.original.isAnimated).toBe(true)
            const strippedAnimated = await stripImageMetadata(animated, 'png', { animated: true })
            expect(strippedAnimated.changed).toBe(true)
            expect(animatedResult.original.sha256).toBe(sha256(strippedAnimated.bytes))
            expect(animatedResult.original.sha256).not.toBe(sha256(animated))
            expect(animatedResult.original.byteSize).toBe(strippedAnimated.bytes.byteLength)

            // Videos are never passed to the image stripper.
            const video = new Uint8Array(
                await Bun.file(
                    new URL(
                        '../../../../../packages/db/src/fixtures/video-h264.mp4',
                        import.meta.url
                    )
                ).arrayBuffer()
            )
            const videoResult = await upload('clip.mp4', video)
            expect(videoResult.body.status).toBe('ready')
            expect(videoResult.original.sha256).toBe(sha256(video))
            expect(videoResult.original.byteSize).toBe(video.byteLength)

            // Truncated input has nothing to remove, so the bytes pass through
            // unchanged and the bail is recorded as a processing note.
            const bailed = pngWithoutEndChunk(4, 2)
            const bailedResult = await upload('truncated.png', bailed)
            expect(bailedResult.body.status).toBe('ready')
            expect(bailedResult.original.sha256).toBe(sha256(bailed))
            expect(
                notes.some(
                    note => note.code === 'metadata_strip_skipped' && note.source === 'media'
                )
            ).toBe(true)

            // Truncated input that does carry metadata stays fail-closed.
            const corrupt = photo.subarray(0, Math.floor(photo.byteLength * 0.6))
            const corruptResult = await upload('corrupt.jpg', corrupt)
            expect(corruptResult.body.status).toBe('failed')
            expect(corruptResult.body.media.asset.failureCode).toBe('metadata_strip_failed')
        } finally {
            await closeTestDatabase(database)
            await rm(rootDirectory, { recursive: true, force: true })
        }
    })

    it('publishes media routes in the OpenAPI inventory when the media service is enabled', async () => {
        const rootDirectory = await mkdtemp(join(tmpdir(), 'postdot-api-media-openapi-'))
        const database = (await openTestDatabase()).database
        const publisher = createPublisherRuntime(database, {
            apiOrigin: baseURL,
            webOrigin: 'http://localhost:5173',
            publisherEncryptionKey,
            publisherEncryptionKeyId: 'test-v1',
        })
        const auth = createAuth(database, { baseURL, secret })
        const media = createMediaAssetStore(
            database,
            createLocalMediaStore({
                storeId: 'local-test',
                rootDirectory,
                maxObjectBytes: 2_000_000,
            }),
            { now: () => now, deletionGracePeriodMs: 0 }
        )
        const app = createApp({
            auth,
            database,
            publisher,
            media,
            mediaPublicDelivery: createMediaPublicDelivery({
                baseURL,
                signingSecret: mediaPublicUrlSecret,
                now: () => now,
            }),
        })

        try {
            const response = await app.handle(new Request(`${baseURL}/openapi/json`))
            expect(response.status).toBe(200)
            const specification = (await response.json()) as {
                paths: Record<
                    string,
                    { readonly get?: { readonly responses?: Record<string, unknown> } }
                >
            }
            expect(Object.keys(specification.paths)).toEqual(
                expect.arrayContaining([
                    '/api/projects/{projectId}/media',
                    '/api/projects/{projectId}/media/{assetId}',
                    '/api/projects/{projectId}/media/{assetId}/restore',
                    '/api/projects/{projectId}/media/{assetId}/permanent',
                    '/api/projects/{projectId}/media/{assetId}/usage',
                    '/api/projects/{projectId}/media/{assetId}/content',
                    '/api/projects/{projectId}/media/deletion-requests',
                    '/api/projects/{projectId}/media/uploads',
                    '/api/projects/{projectId}/media/uploads/{intentId}',
                    '/api/projects/{projectId}/media/uploads/{intentId}/finalize',
                    '/api/media/public/{token}',
                ])
            )
            expect(
                specification.paths['/api/projects/{projectId}/media/{assetId}/content']?.get
                    ?.responses
            ).toHaveProperty('200')
        } finally {
            await closeTestDatabase(database)
            await rm(rootDirectory, { recursive: true, force: true })
        }
    })
})
