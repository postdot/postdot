// cspell:words moov udta trak mdia minf stbl edts dinf stco ftyp mdat mvhd
import { describe, expect, it } from 'bun:test'
import { createHash } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { createLocalMediaStore } from '@postdot/media'

import { type DatabaseHandle } from './client'
import { createImageDesignStore } from './image-design-store'
import { previewFixturePng } from './image-preview-fixture'
import { createManualStore } from './manual-store'
import {
    createMediaAssetStore,
    MediaSourceCapacityError,
    type MediaAssetStoreOptions,
} from './media-asset-store'
import { closeTestDatabase, openTestDatabase, seedTestWorkspace, toDbValue } from './testing'

const now = 1_800_000_000_000

function createPng(width = 4, height = 3): Uint8Array {
    // Complete decodable PNG: finalization strips metadata by parsing
    // the real chunk structure, so header-only fixtures no longer pass.
    return previewFixturePng(width, height)
}

function streamOf(bytes: Uint8Array): ReadableStream<Uint8Array> {
    return new Blob([bytes]).stream()
}

function exifTiffWithGps(orientation: number): Uint8Array {
    const bytes: number[] = []
    const push16 = (value: number) => bytes.push(value & 0xff, (value >> 8) & 0xff)
    const push32 = (value: number) =>
        bytes.push(value & 0xff, (value >> 8) & 0xff, (value >> 16) & 0xff, (value >> 24) & 0xff)
    bytes.push(0x49, 0x49)
    push16(42)
    push32(8)
    push16(2)
    push16(0x0112)
    push16(3)
    push32(1)
    push16(orientation)
    push16(0)
    push16(0x8825)
    push16(4)
    push32(1)
    push32(38)
    push32(0)
    push16(2)
    push16(0x0001)
    push16(2)
    push32(2)
    bytes.push(0x4e, 0x00, 0x00, 0x00)
    push16(0x0002)
    push16(5)
    push32(3)
    push32(68)
    push32(0)
    push32(48)
    push32(1)
    push32(51)
    push32(1)
    push32(0)
    push32(1)
    return new Uint8Array(bytes)
}

async function jpegWithGps(orientation: number): Promise<Uint8Array> {
    const plain = new Uint8Array(
        await (
            await new Bun.Image(new Blob([previewFixturePng(3, 2)])).jpeg({ quality: 95 }).blob()
        ).arrayBuffer()
    )
    const tiff = exifTiffWithGps(orientation)
    const segment = new Uint8Array(10 + tiff.byteLength)
    segment[0] = 0xff
    segment[1] = 0xe1
    new DataView(segment.buffer).setUint16(2, segment.byteLength - 2)
    segment.set(new TextEncoder().encode('Exif\0\0'), 4)
    segment.set(tiff, 10)
    const out = new Uint8Array(2 + segment.byteLength + plain.byteLength - 2)
    out.set(plain.subarray(0, 2), 0)
    out.set(segment, 2)
    out.set(plain.subarray(2), 2 + segment.byteLength)
    return out
}

function jpegHasExifSegment(bytes: Uint8Array): boolean {
    let offset = 2
    while (offset + 1 < bytes.byteLength && bytes[offset] === 0xff) {
        const marker = bytes[offset + 1]!
        if (marker === 0xda || marker === 0xd9) return false
        if (marker === 0xe1) return true
        if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
            offset += 2
            continue
        }
        const length = (bytes[offset + 2]! << 8) | bytes[offset + 3]!
        offset += 2 + length
    }
    return false
}

function webpChunk(type: string, data: Uint8Array): Uint8Array {
    const out = new Uint8Array(8 + data.byteLength + (data.byteLength % 2))
    out.set(new TextEncoder().encode(type), 0)
    new DataView(out.buffer).setUint32(4, data.byteLength, true)
    out.set(data, 8)
    return out
}

function webpChunkTypes(bytes: Uint8Array): string[] {
    const types: string[] = []
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    let offset = 12
    while (offset + 8 <= bytes.byteLength) {
        const type = new TextDecoder().decode(bytes.subarray(offset, offset + 4))
        const size = view.getUint32(offset + 4, true)
        types.push(type)
        offset += 8 + size + (size % 2)
    }
    return types
}

function webpVp8xFlags(bytes: Uint8Array): number {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    let offset = 12
    while (offset + 8 <= bytes.byteLength) {
        const type = new TextDecoder().decode(bytes.subarray(offset, offset + 4))
        const size = view.getUint32(offset + 4, true)
        if (type === 'VP8X') return bytes[offset + 8]!
        offset += 8 + size + (size % 2)
    }
    throw new Error('no VP8X chunk')
}

/**
 * An animated WebP (VP8X animation flag, one ANMF frame) carrying a GPS EXIF
 * chunk with a non-upright orientation: stripping must remove the EXIF
 * chunk without re-encoding the animation away.
 */
async function animatedWebpWithGps(): Promise<Uint8Array> {
    const still = new Uint8Array(
        await (
            await new Bun.Image(new Blob([previewFixturePng(3, 2)])).webp({ quality: 95 }).blob()
        ).arrayBuffer()
    )
    const view = new DataView(still.buffer, still.byteOffset, still.byteLength)
    const stillChunks: Uint8Array[] = []
    let offset = 12
    while (offset + 8 <= still.byteLength) {
        const size = view.getUint32(offset + 4, true)
        stillChunks.push(still.subarray(offset, offset + 8 + size + (size % 2)))
        offset += 8 + size + (size % 2)
    }
    const vp8xData = new Uint8Array(10)
    vp8xData[0] = 0x02 | 0x08 | 0x04
    vp8xData[4] = 2
    vp8xData[7] = 1
    const frameHeader = new Uint8Array(16)
    const frame = new Uint8Array(16 + stillChunks.reduce((sum, chunk) => sum + chunk.byteLength, 0))
    frame.set(frameHeader, 0)
    let at = 16
    for (const chunk of stillChunks) {
        frame.set(chunk, at)
        at += chunk.byteLength
    }
    const chunks = [
        webpChunk('VP8X', vp8xData),
        webpChunk('ANIM', new Uint8Array(6)),
        webpChunk('ANMF', frame),
        webpChunk('EXIF', exifTiffWithGps(6)),
    ]
    const body = chunks.reduce((sum, chunk) => sum + chunk.byteLength, 0) + 4
    const out = new Uint8Array(8 + body)
    out.set(new TextEncoder().encode('RIFF'), 0)
    new DataView(out.buffer).setUint32(4, body, true)
    out.set(new TextEncoder().encode('WEBP'), 8)
    let cursor = 12
    for (const chunk of chunks) {
        out.set(chunk, cursor)
        cursor += chunk.byteLength
    }
    return out
}

async function seedProject(database: DatabaseHandle, suffix: string) {
    const projectId = `project-${suffix}`
    const actorId = `actor-${suffix}`
    await database.sql
        .statement('insert into "projects" ("id", "name", "workspace_id") values (?1, ?2, ?3)')
        .run(projectId, `Project ${suffix}`, await seedTestWorkspace(database))
    await database.sql
        .statement(
            'insert into "actors" ("id", "project_id", "kind", "subject_id", "display_name") values (?1, ?2, ?3, ?4, ?5)'
        )
        .run(actorId, projectId, 'human', `subject-${suffix}`, `Editor ${suffix}`)
    return { projectId, subjectId: `subject-${suffix}`, actorId }
}

interface MediaFixtureOptions {
    readonly videoPoster?: MediaAssetStoreOptions['videoPoster']
    readonly onVideoReady?: MediaAssetStoreOptions['onVideoReady']
    readonly onProcessingFailure?: MediaAssetStoreOptions['onProcessingFailure']
    readonly now?: () => number
    readonly uploadIntentTtlMs?: number
    readonly maxSourceBytes?: number
    readonly deletionGracePeriodMs?: number
}

async function withFixture<T>(
    callback: (fixture: {
        database: DatabaseHandle
        media: ReturnType<typeof createMediaAssetStore>
        rootDirectory: string
        store: ReturnType<typeof createLocalMediaStore>
        projectId: string
        subjectId: string
        actorId: string
    }) => Promise<T>,
    options: MediaFixtureOptions = {}
): Promise<T> {
    const rootDirectory = await mkdtemp(join(tmpdir(), 'postdot-media-assets-'))
    const database = (await openTestDatabase()).database
    const project = await seedProject(database, 'media')
    const store = createLocalMediaStore({
        storeId: 'local-default',
        rootDirectory,
        maxObjectBytes: 2_000_000,
    })
    const media = createMediaAssetStore(database, store, {
        videoPoster: options.videoPoster,
        onVideoReady: options.onVideoReady,
        onProcessingFailure: options.onProcessingFailure,
        now: options.now ?? (() => now),
        createId: (() => {
            let value = 0
            return () => `media-id-${++value}`
        })(),
        uploadIntentTtlMs: options.uploadIntentTtlMs,
        maxSourceBytes: options.maxSourceBytes,
        deletionGracePeriodMs: options.deletionGracePeriodMs ?? 0,
    })

    try {
        return await callback({
            database,
            media,
            rootDirectory,
            store,
            ...project,
        })
    } finally {
        await closeTestDatabase(database)
        await rm(rootDirectory, { recursive: true, force: true })
    }
}

describe('installation source media budget', () => {
    it('rejects concurrent reservations across projects and releases an expired reservation', async () => {
        let current = now
        await withFixture(
            async ({ database, media, projectId, subjectId }) => {
                const other = await seedProject(database, 'other')
                const input = { originalFilename: 'clip.mp4', expectedSize: 61 }
                const reservations = await Promise.allSettled([
                    media.reserveUpload({ projectId, subjectId, ...input }),
                    media.reserveUpload({ ...other, ...input }),
                ])
                const succeeded = reservations.filter(result => result.status === 'fulfilled')
                const rejected = reservations.filter(result => result.status === 'rejected')
                expect(succeeded).toHaveLength(1)
                expect(succeeded[0]?.value?.intent.expectedSize).toBe(61)
                expect(rejected).toHaveLength(1)
                expect(rejected[0]?.reason).toBeInstanceOf(MediaSourceCapacityError)

                current += 61_000
                expect((await media.reconcile()).expiredUploads).toBe(1)
                expect(await media.reserveUpload({ ...other, ...input })).not.toBeNull()
            },
            { maxSourceBytes: 100, uploadIntentTtlMs: 60_000, now: () => current }
        )
    })

    it('charges stored assets in trash until the original is physically purged', async () => {
        await withFixture(
            async ({ media, projectId, subjectId }) => {
                const bytes = createPng()
                const input = {
                    projectId,
                    subjectId,
                    originalFilename: 'cover.png',
                    expectedSize: bytes.length,
                }
                const reservation = await media.reserveUpload(input)
                if (!reservation) throw new Error('Missing media reservation')
                const intentId = reservation.intent.id
                const assetId = reservation.asset.id
                expect(
                    (
                        await media.upload({
                            projectId,
                            subjectId,
                            intentId,
                            source: streamOf(bytes),
                        })
                    ).kind
                ).toBe('uploaded')
                expect((await media.finalizeUpload({ projectId, subjectId, intentId })).kind).toBe(
                    'ready'
                )
                expect((await media.requestDeletion(projectId, assetId, subjectId)).kind).toBe(
                    'requested'
                )

                await expect(media.reserveUpload(input)).rejects.toBeInstanceOf(
                    MediaSourceCapacityError
                )
                expect(
                    (await media.permanentlyDeleteAsset(projectId, assetId, subjectId)).kind
                ).toBe('deleted')
                expect(await media.reserveUpload(input)).not.toBeNull()
            },
            { maxSourceBytes: 150 }
        )
    })

    it('keeps the editor state saved beside the asset through finalize', async () => {
        await withFixture(async ({ media, projectId, subjectId }) => {
            const bytes = createPng()
            const editorState = JSON.stringify({ version: 1, layers: [] })
            const reservation = await media.reserveUpload({
                projectId,
                subjectId,
                originalFilename: 'meme.png',
                expectedSize: bytes.length,
                editorState,
            })
            if (!reservation) throw new Error('Missing media reservation')
            expect(reservation.asset.editorState).toBe(editorState)
            await media.upload({
                projectId,
                subjectId,
                intentId: reservation.intent.id,
                source: streamOf(bytes),
            })
            expect(
                (
                    await media.finalizeUpload({
                        projectId,
                        subjectId,
                        intentId: reservation.intent.id,
                    })
                ).kind
            ).toBe('ready')
            const asset = await media.getAsset(projectId, reservation.asset.id, subjectId)
            expect(asset?.asset.editorState).toBe(editorState)
        })
    })

    it('applies a saved media budget at runtime over its initial value', async () => {
        await withFixture(
            async ({ media, projectId, subjectId }) => {
                const input = { projectId, subjectId, originalFilename: 'clip.mp4' }
                expect(await media.readMediaSettings()).toMatchObject({
                    maxSourceBytes: 100,
                    updatedAt: null,
                })
                await media.writeMediaSettings({
                    maxSourceBytes: 40,
                    temporaryVideoRetentionDays: 3,
                })
                await expect(
                    media.reserveUpload({ ...input, expectedSize: 41 })
                ).rejects.toBeInstanceOf(MediaSourceCapacityError)
                expect(await media.getUploadPolicy(projectId, subjectId)).toMatchObject({
                    maxFileSize: 40,
                })
                await media.writeMediaSettings({
                    maxSourceBytes: null,
                    temporaryVideoRetentionDays: 3,
                })
                expect(await media.readMediaSettings()).toMatchObject({
                    maxSourceBytes: null,
                    temporaryVideoRetentionMs: 3 * 86_400_000,
                })
                expect(await media.reserveUpload({ ...input, expectedSize: 41 })).not.toBeNull()
            },
            { maxSourceBytes: 100 }
        )
    })

    it('accounts for the actual bytes of an invalid source retained after inspection', async () => {
        await withFixture(
            async ({ media, projectId, subjectId }) => {
                const input = { projectId, subjectId, originalFilename: 'clip.mp4' }
                const reservation = await media.reserveUpload(input)
                if (!reservation) throw new Error('Missing media reservation')
                const upload = { projectId, subjectId, intentId: reservation.intent.id }
                await media.upload({ ...upload, source: streamOf(new Uint8Array(10)) })
                const failed = await media.finalizeUpload(upload)
                expect(failed).toMatchObject({
                    kind: 'failed',
                    reservation: { representation: { byteSize: 10 } },
                })
                await expect(
                    media.reserveUpload({ ...input, expectedSize: 91 })
                ).rejects.toBeInstanceOf(MediaSourceCapacityError)
                expect(await media.reserveUpload({ ...input, expectedSize: 90 })).not.toBeNull()
            },
            { maxSourceBytes: 100 }
        )
    })

    it.each(['finalize', 'reconcile'] as const)(
        'releases the budget of a missing source during %s',
        async operation => {
            await withFixture(
                async ({ media, store, projectId, subjectId }) => {
                    const bytes = createPng()
                    const input = {
                        projectId,
                        subjectId,
                        originalFilename: 'cover.png',
                        expectedSize: bytes.length,
                    }
                    const reservation = await media.reserveUpload(input)
                    if (!reservation) throw new Error('Missing media reservation')
                    const upload = { projectId, subjectId, intentId: reservation.intent.id }
                    await media.upload({ ...upload, source: streamOf(bytes) })
                    if (operation === 'reconcile') {
                        expect((await media.finalizeUpload(upload)).kind).toBe('ready')
                    }
                    await store.delete(reservation.representation.objectKey)
                    if (operation === 'reconcile') {
                        expect((await media.reconcile()).missingObjects).toBe(1)
                    } else {
                        expect((await media.finalizeUpload(upload)).kind).toBe('failed')
                    }
                    expect(await media.reserveUpload(input)).not.toBeNull()
                },
                { maxSourceBytes: 150 }
            )
        }
    )

    it('bounds unknown-size uploads by the remaining capacity', async () => {
        await withFixture(
            async ({ media, projectId, subjectId }) => {
                const input = { projectId, subjectId, originalFilename: 'cover.png' }
                await media.reserveUpload({ ...input, expectedSize: 60 })
                const reservation = await media.reserveUpload(input)
                if (!reservation) throw new Error('Missing media reservation')
                expect(reservation.upload.maxBytes).toBe(40)
                const upload = { projectId, subjectId, intentId: reservation.intent.id }
                await expect(
                    media.upload({ ...upload, source: streamOf(new Uint8Array(41)) })
                ).rejects.toBeInstanceOf(MediaSourceCapacityError)
                expect(await media.reserveUpload({ ...input, expectedSize: 40 })).not.toBeNull()
            },
            { maxSourceBytes: 100 }
        )
    })
})

describe('project media lifecycle', () => {
    it('protects media referenced by an unpublished composer draft', async () => {
        await withFixture(async ({ database, media, projectId, subjectId }) => {
            const reservation = await media.reserveUpload({
                projectId,
                subjectId,
                originalFilename: 'clip.mp4',
            })
            if (!reservation) throw new Error('Missing media reservation')
            const assetId = reservation.asset.id
            const manual = createManualStore(database, { now: () => now, media })
            await manual.savePublicationComposerDraft({
                projectId,
                subjectId,
                expectedRevision: 0,
                content: { sourceMedia: [{ assetId }] },
            })
            expect(await media.requestDeletion(projectId, assetId, subjectId)).toEqual({
                kind: 'blocked',
                reason: 'referenced',
            })
        })
    })

    it('moves deleted assets out of the library and restores them from the trash before expiry', async () => {
        let current = now
        await withFixture(
            async ({ media, projectId, subjectId }) => {
                const reservation = await media.reserveUpload({
                    projectId,
                    subjectId,
                    originalFilename: 'recoverable.png',
                })
                expect(reservation).not.toBeNull()
                if (reservation === null) throw new Error('Reservation was not created')

                await media.upload({
                    projectId,
                    subjectId,
                    intentId: reservation.intent.id,
                    source: streamOf(createPng()),
                })
                const finalized = await media.finalizeUpload({
                    projectId,
                    subjectId,
                    intentId: reservation.intent.id,
                })
                expect(finalized.kind).toBe('ready')

                expect(
                    (await media.requestDeletion(projectId, reservation.asset.id, subjectId)).kind
                ).toBe('requested')
                expect((await media.listAssetsPage({ projectId, subjectId }))?.items).toEqual([])
                expect((await media.listAssetsPage({ projectId, subjectId }))?.trashCount).toBe(1)

                const trash = await media.listAssetsPage({ projectId, subjectId, view: 'trash' })
                expect(trash).toMatchObject({ total: 1, trashCount: 1, retentionMs: 60_000 })
                expect(trash?.items[0]?.asset.state).toBe('deletion_requested')

                const restored = await media.restoreDeletion(
                    projectId,
                    reservation.asset.id,
                    subjectId,
                    current + 59_999
                )
                expect(restored.kind).toBe('restored')
                expect(restored.kind === 'restored' ? restored.media.asset.state : null).toBe(
                    'ready'
                )
                expect((await media.listAssetsPage({ projectId, subjectId }))?.items).toHaveLength(
                    1
                )
                expect(
                    (await media.listAssetsPage({ projectId, subjectId, view: 'trash' }))?.total
                ).toBe(0)

                await media.requestDeletion(projectId, reservation.asset.id, subjectId)
                current += 60_000
                expect(
                    await media.restoreDeletion(projectId, reservation.asset.id, subjectId, current)
                ).toEqual({ kind: 'expired' })
                expect(
                    await media.listAssetsPage({ projectId, subjectId, view: 'trash' })
                ).toMatchObject({
                    total: 0,
                    trashCount: 0,
                })
            },
            { now: () => current, deletionGracePeriodMs: 60_000 }
        )
    })

    it('stores two private previews under one asset and purges all bytes with the original', async () => {
        await withFixture(async ({ media, projectId, subjectId, store }) => {
            const bytes = previewFixturePng()
            const reservation = (await media.reserveUpload({
                projectId,
                subjectId,
                originalFilename: 'large.png',
                expectedSize: bytes.length,
                contentType: 'image/png',
            }))!
            await media.upload({
                projectId,
                subjectId,
                intentId: reservation.intent.id,
                source: streamOf(bytes),
            })
            expect(
                (
                    await media.finalizeUpload({
                        projectId,
                        subjectId,
                        intentId: reservation.intent.id,
                    })
                ).kind
            ).toBe('ready')
            const asset = (await media.getAsset(projectId, reservation.asset.id, subjectId))!
            expect((await media.listAssetsPage({ projectId, subjectId }))?.total).toBe(1)
            expect(asset.representations).toHaveLength(3)
            const derived = asset.representations.filter(item => item.kind === 'derived')
            expect(derived.map(item => item.width).sort((a, b) => a! - b!)).toEqual([256, 768])
            for (const item of derived) {
                expect(item.sourceRepresentationId).toBe(reservation.representation.id)
                expect(item.state).toBe('ready')
                expect(item.byteSize!).toBeLessThan(bytes.length)
                expect(JSON.parse(item.recipeJson!).placeholder).toMatch(/^data:image\/png;base64,/)
            }
            const original = await media.openAssetContent(projectId, asset.asset.id, subjectId)
            expect(new Uint8Array(await new Response(original!.stream).arrayBuffer())).toEqual(
                new Uint8Array(bytes)
            )
            const thumbnail = await media.openAssetContent(
                projectId,
                asset.asset.id,
                subjectId,
                undefined,
                'thumbnail'
            )
            const thumbnailBytes = await new Response(thumbnail!.stream).blob()
            expect((await new Bun.Image(thumbnailBytes).metadata()).width).toBe(256)
            expect(
                await media.openAssetContent(
                    projectId,
                    asset.asset.id,
                    'stranger',
                    undefined,
                    'thumbnail'
                )
            ).toBeNull()
            // A missing optional preview does not take a usable original out of service.
            await store.delete(derived[0]!.objectKey)
            await media.reconcile()
            expect((await media.getAsset(projectId, asset.asset.id, subjectId))?.asset.state).toBe(
                'ready'
            )
            expect((await media.requestDeletion(projectId, asset.asset.id, subjectId)).kind).toBe(
                'requested'
            )
            expect(
                (await media.permanentlyDeleteAsset(projectId, asset.asset.id, subjectId)).kind
            ).toBe('deleted')
            for (const item of asset.representations)
                expect(await store.stat(item.objectKey)).toBeNull()
            console.info(
                'Preview bytes:',
                bytes.length,
                derived.map(item => item.byteSize)
            )
        })
    })

    it('waits for a preview write before purging an import deleted during generation', async () => {
        await withFixture(async ({ media, projectId, subjectId, store }) => {
            const bytes = previewFixturePng(4, 3)
            const reservation = (await media.reserveUpload({
                projectId,
                subjectId,
                originalFilename: 'race.png',
                expectedSize: bytes.length,
                contentType: 'image/png',
            }))!
            await media.upload({
                projectId,
                subjectId,
                intentId: reservation.intent.id,
                source: streamOf(bytes),
            })
            const put = store.put.bind(store)
            let release!: () => void
            let started!: () => void
            const held = new Promise<void>(resolve => {
                release = resolve
            })
            const reached = new Promise<void>(resolve => {
                started = resolve
            })
            store.put = async (key, source, options) => {
                if (key.startsWith('previews/')) {
                    started()
                    await held
                }
                return put(key, source, options)
            }
            const finalizing = media.finalizeUpload({
                projectId,
                subjectId,
                intentId: reservation.intent.id,
            })
            await reached
            const snapshot = (await media.getAsset(projectId, reservation.asset.id, subjectId))!
            expect(
                (await media.requestDeletion(projectId, reservation.asset.id, subjectId)).kind
            ).toBe('requested')
            const purging = media.permanentlyDeleteAsset(projectId, reservation.asset.id, subjectId)
            release()
            await finalizing
            expect((await purging).kind).toBe('deleted')
            for (const item of snapshot.representations)
                expect(await store.stat(item.objectKey)).toBeNull()
            expect(await media.getAsset(projectId, reservation.asset.id, subjectId)).toBeNull()
        })
    })

    it('preserves the original and tracks cleanup when preview storage fails after writing bytes', async () => {
        await withFixture(async ({ media, projectId, subjectId, store }) => {
            const bytes = previewFixturePng(4, 3)
            const reservation = (await media.reserveUpload({
                projectId,
                subjectId,
                originalFilename: 'failure.png',
                expectedSize: bytes.length,
                contentType: 'image/png',
            }))!
            await media.upload({
                projectId,
                subjectId,
                intentId: reservation.intent.id,
                source: streamOf(bytes),
            })
            const put = store.put.bind(store)
            store.put = async (key, source, options) => {
                const result = await put(key, source, options)
                if (key.startsWith('previews/')) throw new Error('Simulated storage failure')
                return result
            }
            expect(
                (
                    await media.finalizeUpload({
                        projectId,
                        subjectId,
                        intentId: reservation.intent.id,
                    })
                ).kind
            ).toBe('ready')
            const asset = (await media.getAsset(projectId, reservation.asset.id, subjectId))!
            expect(asset.representations.find(item => item.kind === 'derived')?.state).toBe(
                'failed'
            )
            const fallback = await media.openAssetContent(
                projectId,
                asset.asset.id,
                subjectId,
                undefined,
                'thumbnail'
            )
            expect(new Uint8Array(await new Response(fallback!.stream).arrayBuffer())).toEqual(
                new Uint8Array(bytes)
            )
            expect((await media.requestDeletion(projectId, asset.asset.id, subjectId)).kind).toBe(
                'requested'
            )
            expect(
                (await media.permanentlyDeleteAsset(projectId, asset.asset.id, subjectId)).kind
            ).toBe('deleted')
            for (const item of asset.representations)
                expect(await store.stat(item.objectKey)).toBeNull()
        })
    })

    it('backfills legacy images without duplicates and repairs only the missing stored variant', async () => {
        await withFixture(async ({ media, projectId, subjectId, store, database }) => {
            const bytes = previewFixturePng(40, 30)
            const reservation = (await media.reserveUpload({
                projectId,
                subjectId,
                originalFilename: 'legacy.png',
                expectedSize: bytes.length,
                contentType: 'image/png',
            }))!
            await media.upload({
                projectId,
                subjectId,
                intentId: reservation.intent.id,
                source: streamOf(bytes),
            })
            await media.finalizeUpload({ projectId, subjectId, intentId: reservation.intent.id })
            const initial = (await media.getAsset(projectId, reservation.asset.id, subjectId))!
            for (const item of initial.representations.filter(item => item.kind === 'derived'))
                await store.delete(item.objectKey)
            await database.sql
                .statement(
                    "delete from media_representations where asset_id = ? and kind = 'derived'"
                )
                .run(reservation.asset.id)
            expect(await media.generateMissingImagePreviews({ dryRun: true })).toEqual({
                eligible: 1,
                generated: 0,
                alreadyReady: 0,
                failed: 0,
            })
            expect(
                (await media.getAsset(projectId, reservation.asset.id, subjectId))?.representations
            ).toHaveLength(1)
            expect(
                await media.generateMissingImagePreviews({ projectId: 'other-project' })
            ).toEqual({ eligible: 0, generated: 0, alreadyReady: 0, failed: 0 })
            expect(await media.generateMissingImagePreviews()).toEqual({
                eligible: 1,
                generated: 1,
                alreadyReady: 0,
                failed: 0,
            })
            const filled = (await media.getAsset(projectId, reservation.asset.id, subjectId))!
            expect(filled.representations).toHaveLength(3)
            expect(await media.generateMissingImagePreviews()).toEqual({
                eligible: 1,
                generated: 0,
                alreadyReady: 1,
                failed: 0,
            })
            expect(
                (await media.getAsset(projectId, reservation.asset.id, subjectId))?.representations
            ).toEqual(filled.representations)
            const previews = filled.representations.filter(item => item.kind === 'derived')
            await store.delete(previews[0]!.objectKey)
            expect(await media.generateMissingImagePreviews()).toEqual({
                eligible: 1,
                generated: 1,
                alreadyReady: 0,
                failed: 0,
            })
            const repaired = (await media.getAsset(projectId, reservation.asset.id, subjectId))!
            expect(repaired.representations.find(item => item.id === previews[0]!.id)?.state).toBe(
                'failed'
            )
            expect(repaired.representations.find(item => item.id === previews[1]!.id)).toEqual(
                previews[1]
            )
            expect(
                repaired.representations.filter(
                    item => item.kind === 'derived' && item.state === 'ready'
                )
            ).toHaveLength(2)
            expect(repaired.representations.find(item => item.kind === 'original')).toEqual(
                initial.representations.find(item => item.kind === 'original')
            )
            const original = await media.openAssetContent(
                projectId,
                reservation.asset.id,
                subjectId
            )
            expect(new Uint8Array(await new Response(original!.stream).arrayBuffer())).toEqual(
                new Uint8Array(bytes)
            )
            await media.requestDeletion(projectId, reservation.asset.id, subjectId)
            expect((await media.generateMissingImagePreviews()).eligible).toBe(0)
        })
    })

    it('reserves, streams, verifies, and finalizes an immutable representation', async () => {
        await withFixture(async ({ media, projectId, subjectId }) => {
            const bytes = createPng()
            const reservation = await media.reserveUpload({
                projectId,
                subjectId,
                originalFilename: 'cover.png',
                defaultAccessibilityText: 'Postdot cover',
                expectedSize: bytes.byteLength,
                contentType: 'text/plain',
            })
            expect(reservation).not.toBeNull()
            expect(reservation?.asset.state).toBe('reserved')
            expect(reservation?.representation.state).toBe('reserved')
            expect(reservation?.intent.state).toBe('pending')

            const uploaded = await media.upload({
                projectId,
                subjectId,
                intentId: reservation?.intent.id ?? '',
                source: streamOf(bytes),
            })
            expect(uploaded.kind).toBe('uploaded')
            if (uploaded.kind !== 'uploaded') return
            expect(uploaded.reservation.asset.state).toBe('stored')

            // Losing the upload response must not strand the intent or replace its bytes.
            const retry = await media.upload({
                projectId,
                subjectId,
                intentId: uploaded.reservation.intent.id,
                source: streamOf(createPng(8, 6)),
            })
            expect(retry).toMatchObject({
                kind: 'uploaded',
                reservation: { asset: { id: uploaded.reservation.asset.id } },
            })

            const finalized = await media.finalizeUpload({
                projectId,
                subjectId,
                intentId: uploaded.reservation.intent.id,
            })
            expect(finalized.kind).toBe('ready')
            if (finalized.kind !== 'ready') return
            expect(finalized.reservation.asset.state).toBe('ready')
            expect(finalized.reservation.representation).toMatchObject({
                state: 'ready',
                detectedContentType: 'image/png',
                detectedFormat: 'png',
                family: 'image',
                byteSize: bytes.byteLength,
                width: 4,
                height: 3,
                isAnimated: false,
            })
            expect(finalized.reservation.representation.sha256).toMatch(/^[a-f0-9]{64}$/)
            expect(finalized.reservation.intent.state).toBe('consumed')
            const selected = await media.openRepresentationContent(
                projectId,
                finalized.reservation.asset.id,
                finalized.reservation.representation.id,
                { start: 5, end: 9 }
            )
            expect(selected?.size).toBe(bytes.byteLength)
            expect(new Uint8Array(await new Response(selected?.stream).arrayBuffer())).toEqual(
                bytes.slice(5, 9)
            )
        })
    })

    it('does not trust a declared MIME type and records invalid bytes as failed', async () => {
        await withFixture(async ({ media, projectId, subjectId }) => {
            const reservation = await media.reserveUpload({
                projectId,
                subjectId,
                originalFilename: 'not-really-an-image.png',
                contentType: 'image/png',
            })
            expect(reservation).not.toBeNull()
            const uploaded = await media.upload({
                projectId,
                subjectId,
                intentId: reservation?.intent.id ?? '',
                source: streamOf(new TextEncoder().encode('not an image')),
            })
            expect(uploaded.kind).toBe('uploaded')

            const finalized = await media.finalizeUpload({
                projectId,
                subjectId,
                intentId: reservation?.intent.id ?? '',
            })
            expect(finalized.kind).toBe('failed')
            if (finalized.kind !== 'failed') return
            expect(finalized.reservation.asset).toMatchObject({
                state: 'failed',
                failureCode: 'unsupported_format',
            })
            expect(finalized.reservation.representation.declaredContentType).toBe('image/png')
            expect(finalized.reservation.representation.detectedContentType).toBeNull()
        })
    })

    it('supports a separately uploaded object through the same finalizer', async () => {
        await withFixture(async ({ media, store, projectId, subjectId }) => {
            const bytes = createPng(8, 5)
            const reservation = await media.reserveUpload({
                projectId,
                subjectId,
                originalFilename: 'direct.png',
                expectedSize: bytes.byteLength,
            })
            expect(reservation).not.toBeNull()
            if (reservation === null) throw new Error('Reservation was not created')
            await store.put(reservation.representation.objectKey, streamOf(bytes), {
                expectedSize: bytes.byteLength,
            })

            const finalized = await media.finalizeUpload({
                projectId,
                subjectId,
                intentId: reservation.intent.id,
            })
            expect(finalized.kind).toBe('ready')
            if (finalized.kind === 'ready') {
                expect(finalized.reservation.representation.width).toBe(8)
                expect(finalized.reservation.representation.height).toBe(5)
            }
        })
    })

    it('lists media with a stable cursor and literal filename search', async () => {
        await withFixture(async ({ media, projectId, subjectId }) => {
            async function createReady(filename: string) {
                const reservation = await media.reserveUpload({
                    projectId,
                    subjectId,
                    originalFilename: filename,
                })
                expect(reservation).not.toBeNull()
                if (reservation === null) throw new Error('Reservation was not created')

                const uploaded = await media.upload({
                    projectId,
                    subjectId,
                    intentId: reservation.intent.id,
                    source: streamOf(createPng()),
                })
                expect(uploaded.kind).toBe('uploaded')

                const finalized = await media.finalizeUpload({
                    projectId,
                    subjectId,
                    intentId: reservation.intent.id,
                })
                expect(finalized.kind).toBe('ready')
                if (finalized.kind !== 'ready') throw new Error('Media was not finalized')
                return finalized.reservation
            }

            await createReady('alpha.png')
            await createReady('Beta cover.png')
            await createReady('gamma.png')

            const firstPage = await media.listAssetsPage({ projectId, subjectId, limit: 2 })
            expect(firstPage).not.toBeNull()
            expect(firstPage?.items.map(item => item.asset.originalFilename)).toEqual([
                'gamma.png',
                'Beta cover.png',
            ])
            expect(firstPage?.total).toBe(3)
            expect(firstPage?.nextCursor).not.toBeNull()

            const secondPage = await media.listAssetsPage({
                projectId,
                subjectId,
                cursor: firstPage?.nextCursor,
                limit: 2,
            })
            expect(secondPage?.items.map(item => item.asset.originalFilename)).toEqual([
                'alpha.png',
            ])
            expect(secondPage?.nextCursor).toBeNull()

            const searched = await media.listAssetsPage({
                projectId,
                subjectId,
                search: 'BETA',
            })
            expect(searched?.items.map(item => item.asset.originalFilename)).toEqual([
                'Beta cover.png',
            ])

            const wildcardSearch = await media.listAssetsPage({
                projectId,
                subjectId,
                search: '%',
            })
            expect(wildcardSearch?.items).toEqual([])

            await expect(
                media.listAssetsPage({ projectId, subjectId, cursor: 'invalid-cursor' })
            ).rejects.toThrow()
        })
    })

    it('paginates a large media catalog without skipping or duplicating assets', async () => {
        await withFixture(async ({ database, media, projectId, actorId, subjectId }) => {
            const timestamp = now
            const checksum = 'a'.repeat(64)

            await database.sql.transaction(async () => {
                for (let index = 0; index < 1_000; index += 1) {
                    const assetId = `large-asset-${String(index).padStart(4, '0')}`
                    const createdAt = timestamp - index
                    await database.sql
                        .statement(`insert into media_assets (
                            id, project_id, original_filename, default_accessibility_text,
                            state, created_by_actor_id, created_at, updated_at
                        ) values (?, ?, ?, null, 'ready', ?, ?, ?)`)
                        .run(assetId, projectId, `${assetId}.png`, actorId, createdAt, createdAt)
                    await database.sql
                        .statement(`insert into media_representations (
                            id, project_id, asset_id, kind, state, store_id, object_key,
                            declared_content_type, detected_content_type, detected_format,
                            family, byte_size, sha256, width, height, is_animated,
                            created_at, updated_at
                        ) values (?, ?, ?, 'original', 'ready', ?, ?, 'image/png', 'image/png',
                                  'png', 'image', 128, ?, 16, 16, 0, ?, ?)`)
                        .run(
                            `large-representation-${String(index).padStart(4, '0')}`,
                            projectId,
                            assetId,
                            'local-default',
                            `large/${assetId}.png`,
                            checksum,
                            createdAt,
                            createdAt
                        )
                }
            })

            const seenAssetIds = new Set<string>()
            let cursor: string | undefined
            let pageCount = 0
            while (pageCount < 100) {
                const page = await media.listAssetsPage({
                    projectId,
                    subjectId,
                    cursor,
                    limit: 24,
                })
                expect(page).not.toBeNull()
                if (page === null) throw new Error('Media page was not returned')
                expect(page.total).toBe(1_000)
                pageCount += 1
                for (const item of page.items) {
                    expect(seenAssetIds.has(item.asset.id)).toBe(false)
                    seenAssetIds.add(item.asset.id)
                }
                if (page.nextCursor === null) break
                cursor = page.nextCursor
            }

            expect(pageCount).toBe(42)
            expect(seenAssetIds.size).toBe(1_000)
        })
        // 2,000 single-row inserts take network round trips on PostgreSQL.
    }, 30_000)

    it('applies media filters and sort orders before paginating', async () => {
        let currentTime = now
        await withFixture(
            async ({ media, projectId, subjectId }) => {
                async function createReady(filename: string, bytes = createPng()) {
                    const reservation = await media.reserveUpload({
                        projectId,
                        subjectId,
                        originalFilename: filename,
                    })
                    expect(reservation).not.toBeNull()
                    if (reservation === null) throw new Error('Reservation was not created')

                    const uploaded = await media.upload({
                        projectId,
                        subjectId,
                        intentId: reservation.intent.id,
                        source: streamOf(bytes),
                    })
                    expect(uploaded.kind).toBe('uploaded')

                    const finalized = await media.finalizeUpload({
                        projectId,
                        subjectId,
                        intentId: reservation.intent.id,
                    })
                    expect(finalized.kind).toBe('ready')
                    if (finalized.kind !== 'ready') throw new Error('Media was not finalized')
                }

                await createReady('zulu.png')
                currentTime -= 8 * 24 * 60 * 60 * 1_000
                await createReady('alpha.png', new Uint8Array([...createPng(), 1, 2, 3]))
                currentTime -= 32 * 24 * 60 * 60 * 1_000
                await createReady('middle.png')
                currentTime = now

                const byName = await media.listAssetsPage({
                    projectId,
                    subjectId,
                    limit: 2,
                    sort: 'name_asc',
                })
                expect(byName?.items.map(item => item.asset.originalFilename)).toEqual([
                    'alpha.png',
                    'middle.png',
                ])
                expect(byName?.total).toBe(3)
                expect(byName?.nextCursor).not.toBeNull()
                const byNameSecondPage = await media.listAssetsPage({
                    projectId,
                    subjectId,
                    cursor: byName?.nextCursor,
                    sort: 'name_asc',
                    limit: 2,
                })
                expect(byNameSecondPage?.items.map(item => item.asset.originalFilename)).toEqual([
                    'zulu.png',
                ])

                const largest = await media.listAssetsPage({
                    projectId,
                    subjectId,
                    sort: 'largest',
                })
                expect(largest?.items.map(item => item.asset.originalFilename)).toEqual([
                    'alpha.png',
                    'middle.png',
                    'zulu.png',
                ])

                const recent = await media.listAssetsPage({
                    projectId,
                    subjectId,
                    date: 'last_7_days',
                })
                expect(recent?.items.map(item => item.asset.originalFilename)).toEqual(['zulu.png'])
                expect(recent?.total).toBe(1)
                const month = await media.listAssetsPage({
                    projectId,
                    subjectId,
                    date: 'last_30_days',
                })
                expect(month?.items.map(item => item.asset.originalFilename)).toEqual([
                    'zulu.png',
                    'alpha.png',
                ])
                const images = await media.listAssetsPage({
                    projectId,
                    subjectId,
                    family: 'image',
                })
                expect(images?.items).toHaveLength(3)
                const documents = await media.listAssetsPage({
                    projectId,
                    subjectId,
                    family: 'document',
                })
                expect(documents?.items).toEqual([])

                await expect(
                    media.listAssetsPage({
                        projectId,
                        subjectId,
                        cursor: byName?.nextCursor,
                        sort: 'oldest',
                    })
                ).rejects.toThrow()
            },
            { now: () => currentTime }
        )
    })

    it('summarizes source, active, and historical media usage', async () => {
        await withFixture(async ({ database, media, projectId, subjectId }) => {
            async function createReady(filename: string) {
                const reservation = await media.reserveUpload({
                    projectId,
                    subjectId,
                    originalFilename: filename,
                })
                expect(reservation).not.toBeNull()
                if (reservation === null) throw new Error('Reservation was not created')

                const uploaded = await media.upload({
                    projectId,
                    subjectId,
                    intentId: reservation.intent.id,
                    source: streamOf(createPng()),
                })
                expect(uploaded.kind).toBe('uploaded')

                const finalized = await media.finalizeUpload({
                    projectId,
                    subjectId,
                    intentId: reservation.intent.id,
                })
                expect(finalized.kind).toBe('ready')
                if (finalized.kind !== 'ready') throw new Error('Media was not finalized')
                return finalized.reservation
            }

            const activeAsset = await createReady('active.png')
            const historyAsset = await createReady('history.png')
            const manual = createManualStore(database, { now: () => now, media })
            const channel = await manual.createChannel({
                projectId,
                subjectId,
                name: 'Usage destination',
            })
            if (channel === null) throw new Error('The usage channel was not created')

            const activePost = await manual.createPost({
                projectId,
                subjectId,
                title: 'Active launch',
                sourceContent: {
                    body: { text: 'Active source', format: 'plain_text' },
                    media: [{ assetId: activeAsset.asset.id }],
                },
                publications: [
                    {
                        channelId: channel.id,
                        scheduledAt: now + 60_000,
                        targetContent: {
                            body: 'Active target',
                            media: [{ assetId: activeAsset.asset.id }],
                        },
                    },
                ],
            })
            const activePublication = activePost?.publications[0]
            if (activePost === null || activePublication === undefined) {
                throw new Error('The active publication was not created')
            }

            const historyPost = await manual.createPost({
                projectId,
                subjectId,
                title: 'Historical launch',
                sourceContent: {
                    body: { text: 'Historical source', format: 'plain_text' },
                    media: [],
                },
                publications: [
                    {
                        channelId: channel.id,
                        scheduledAt: now,
                        targetContent: {
                            body: 'Historical target',
                            media: [{ assetId: historyAsset.asset.id }],
                        },
                    },
                ],
            })
            const historyPublication = historyPost?.publications[0]
            if (historyPost === null || historyPublication === undefined) {
                throw new Error('The historical publication was not created')
            }
            expect(
                await manual.publishManualPublication({
                    projectId,
                    publicationId: historyPublication.id,
                    subjectId,
                    externalId: 'history-1',
                })
            ).toMatchObject({ state: 'published' })

            const activeUsage = await media.getAssetUsage(
                projectId,
                activeAsset.asset.id,
                subjectId
            )
            expect(activeUsage).toMatchObject({
                assetId: activeAsset.asset.id,
                history: [],
                designs: [],
                auditEventCount: 0,
                active: [
                    {
                        kind: 'post',
                        id: activePost.post.id,
                        postId: activePost.post.id,
                        publicationId: null,
                        title: 'Active launch',
                        publicationState: null,
                        scheduledAt: null,
                        channelName: null,
                        locations: ['source'],
                    },
                    {
                        kind: 'publication',
                        id: activePublication.id,
                        postId: activePost.post.id,
                        publicationId: activePublication.id,
                        title: 'Active launch',
                        publicationState: 'scheduled',
                        scheduledAt: now + 60_000,
                        channelName: 'Usage destination',
                        locations: ['draft', 'target'],
                    },
                ],
            })

            const historyUsage = await media.getAssetUsage(
                projectId,
                historyAsset.asset.id,
                subjectId
            )
            expect(historyUsage).toMatchObject({
                assetId: historyAsset.asset.id,
                active: [],
                history: [
                    {
                        kind: 'publication',
                        id: historyPublication.id,
                        postId: historyPost.post.id,
                        publicationId: historyPublication.id,
                        title: 'Historical launch',
                        publicationState: 'published',
                        scheduledAt: now,
                        channelName: 'Usage destination',
                        locations: ['draft', 'target'],
                    },
                ],
                designs: [],
                auditEventCount: 0,
            })
        })
    })

    it('keeps project access and deletion references fail-closed', async () => {
        await withFixture(async ({ database, media, projectId, subjectId, actorId }) => {
            const bytes = createPng()
            const reservation = await media.reserveUpload({
                projectId,
                subjectId,
                originalFilename: 'referenced.png',
            })
            expect(reservation).not.toBeNull()
            await media.upload({
                projectId,
                subjectId,
                intentId: reservation?.intent.id ?? '',
                source: streamOf(bytes),
            })
            await media.finalizeUpload({
                projectId,
                subjectId,
                intentId: reservation?.intent.id ?? '',
            })

            expect(
                await media.getAsset(projectId, reservation?.asset.id ?? '', 'another-subject')
            ).toBeNull()
            await database.sql
                .statement(
                    'insert into "posts" ("id", "project_id", "source_content", "created_by_actor_id") values (?1, ?2, ?3, ?4)'
                )
                .run(
                    'post-media-request-reference',
                    projectId,
                    toDbValue('json', {
                        body: { text: 'Referenced before deletion', format: 'plain_text' },
                        media: [{ assetId: reservation?.asset.id ?? '' }],
                    }),
                    actorId
                )
            expect(
                await media.requestDeletion(projectId, reservation?.asset.id ?? '', subjectId)
            ).toEqual({ kind: 'blocked', reason: 'referenced' })
            await database.sql
                .statement('delete from posts where id = ?')
                .run('post-media-request-reference')

            const requested = await media.requestDeletion(
                projectId,
                reservation?.asset.id ?? '',
                subjectId
            )
            expect(requested.kind).toBe('requested')
            expect(requested.kind === 'requested' ? requested.media.asset.archivedAt : null).toBe(
                now
            )

            await database.sql
                .statement(`insert into media_backup_fences (id, owner_id, expires_at, created_at, updated_at)
                 values (1, 'backup-test', ?, ?, ?)`)
                .run(now + 1_000, now, now)
            await expect(
                media.permanentlyDeleteAsset(projectId, reservation?.asset.id ?? '', subjectId, now)
            ).resolves.toEqual({ kind: 'blocked', reason: 'backup_in_progress' })
            await database.sql.exec('delete from media_backup_fences where id = 1')

            await database.sql
                .statement(
                    'insert into "posts" ("id", "project_id", "source_content", "created_by_actor_id") values (?1, ?2, ?3, ?4)'
                )
                .run(
                    'post-media-reference',
                    projectId,
                    toDbValue('json', {
                        body: { text: 'Referenced media', format: 'plain_text' },
                        media: [{ assetId: reservation?.asset.id ?? '' }],
                    }),
                    actorId
                )
            const blocked = await media.permanentlyDeleteAsset(
                projectId,
                reservation?.asset.id ?? '',
                subjectId,
                now
            )
            expect(blocked).toEqual({ kind: 'blocked', reason: 'referenced' })

            await database.sql
                .statement('delete from posts where id = ?')
                .run('post-media-reference')
            const deleted = await media.permanentlyDeleteAsset(
                projectId,
                reservation?.asset.id ?? '',
                subjectId,
                now
            )
            expect(deleted.kind).toBe('deleted')
            expect(
                await media.getAsset(projectId, reservation?.asset.id ?? '', subjectId)
            ).toBeNull()
        })
    })

    it('marks a ready asset failed when reconciliation finds its object missing', async () => {
        await withFixture(async ({ media, store, projectId, subjectId }) => {
            const bytes = createPng()
            const reservation = await media.reserveUpload({
                projectId,
                subjectId,
                originalFilename: 'missing.png',
            })
            expect(reservation).not.toBeNull()
            if (reservation === null) throw new Error('Reservation was not created')

            await media.upload({
                projectId,
                subjectId,
                intentId: reservation.intent.id,
                source: streamOf(bytes),
            })
            const finalized = await media.finalizeUpload({
                projectId,
                subjectId,
                intentId: reservation.intent.id,
            })
            expect(finalized.kind).toBe('ready')

            await store.delete(reservation.representation.objectKey)
            await expect(media.reconcile(now)).resolves.toEqual({
                expiredUploads: 0,
                missingObjects: 1,
                deletedAssets: 0,
            })
            const asset = (await media.getAsset(projectId, reservation.asset.id, subjectId))!
            expect(asset).toMatchObject({
                asset: { state: 'failed', failureCode: 'storage_missing' },
            })
            expect(asset.representations.find(item => item.kind === 'original')).toMatchObject({
                state: 'failed',
                failureCode: 'storage_missing',
            })
        })
    })

    it('expires uploaded objects and their intents after the upload deadline', async () => {
        let current = now
        await withFixture(
            async ({ media, store, projectId, subjectId }) => {
                const reservation = await media.reserveUpload({
                    projectId,
                    subjectId,
                    originalFilename: 'expired.png',
                })
                expect(reservation).not.toBeNull()
                if (reservation === null) throw new Error('Reservation was not created')

                await media.upload({
                    projectId,
                    subjectId,
                    intentId: reservation.intent.id,
                    source: streamOf(createPng()),
                })
                current += 2

                await expect(media.reconcile(current)).resolves.toEqual({
                    expiredUploads: 1,
                    missingObjects: 0,
                    deletedAssets: 0,
                })
                expect(await store.stat(reservation.representation.objectKey)).toBeNull()
                expect(
                    await media.getAsset(projectId, reservation.asset.id, subjectId)
                ).toMatchObject({
                    asset: { state: 'failed', failureCode: 'upload_expired' },
                    representations: [{ state: 'failed', failureCode: 'upload_expired' }],
                })
            },
            { now: () => current, uploadIntentTtlMs: 1 }
        )
    })

    it('can delete an incomplete or failed asset without inventing inspection facts', async () => {
        await withFixture(
            async ({ media, projectId, subjectId }) => {
                const reservation = await media.reserveUpload({
                    projectId,
                    subjectId,
                    originalFilename: 'incomplete.png',
                })
                expect(reservation).not.toBeNull()
                if (reservation === null) throw new Error('Reservation was not created')

                const requested = await media.requestDeletion(
                    projectId,
                    reservation.asset.id,
                    subjectId
                )
                expect(requested.kind).toBe('requested')
                if (requested.kind !== 'requested') return
                expect(requested.media.asset.archivedAt).toBe(now)
                expect(requested.media.representations[0]?.state).toBe('deletion_requested')
                expect(
                    await media.restoreDeletion(projectId, reservation.asset.id, subjectId, now)
                ).toEqual({
                    kind: 'not_restorable',
                })

                await expect(
                    media.permanentlyDeleteAsset(projectId, reservation.asset.id, subjectId, now)
                ).resolves.toMatchObject({
                    kind: 'deleted',
                    media: { asset: { state: 'deleted' } },
                })
            },
            { deletionGracePeriodMs: 60_000 }
        )
    })
})

describe('optional video posters', () => {
    it('finalizes before decoding, persists internal variants and preserves original delivery', async () => {
        let decoded = 0
        let signalled = 0
        await withFixture(
            async ({ media, database, projectId, subjectId, store }) => {
                const bytes = new Uint8Array(
                    await Bun.file(
                        new URL('./fixtures/video-h264.mp4', import.meta.url)
                    ).arrayBuffer()
                )
                const reservation = (await media.reserveUpload({
                    projectId,
                    subjectId,
                    originalFilename: 'video.mp4',
                    contentType: 'video/mp4',
                    expectedSize: bytes.length,
                }))!
                await media.upload({
                    projectId,
                    subjectId,
                    intentId: reservation.intent.id,
                    source: streamOf(bytes),
                })
                const result = await media.finalizeUpload({
                    projectId,
                    subjectId,
                    intentId: reservation.intent.id,
                })
                expect(result.kind).toBe('ready')
                expect(signalled).toBe(1)
                expect(decoded).toBe(0)
                expect(await media.listPendingVideoPreviews()).toEqual([
                    { projectId, id: reservation.asset.id },
                ])
                expect(await media.generateVideoPreviews(projectId, reservation.asset.id)).toBe(
                    true
                )
                expect(decoded).toBe(1)
                expect(await media.listPendingVideoPreviews()).toEqual([])
                const asset = (await media.getAsset(projectId, reservation.asset.id, subjectId))!
                expect(
                    asset.representations.filter(
                        item => item.kind === 'derived' && item.state === 'ready'
                    )
                ).toHaveLength(2)
                const original = await media.openAssetContent(
                    projectId,
                    reservation.asset.id,
                    subjectId
                )
                // The fixture udta holds only an encoder tag, no location
                // data, so stripping leaves the file byte-identical.
                expect(new Uint8Array(await new Response(original!.stream).arrayBuffer())).toEqual(
                    bytes
                )
                const preview = await media.openAssetContent(
                    projectId,
                    reservation.asset.id,
                    subjectId,
                    undefined,
                    'thumbnail'
                )
                expect(preview!.representation.detectedContentType).toBe('image/webp')
                expect(
                    await database.sql
                        .statement(
                            "select count(*) as count from audit_events where action = 'project.media_previews.updated'"
                        )
                        .get()
                ).toEqual({ count: 1 })
                expect(await media.generateVideoPreviews(projectId, reservation.asset.id)).toBe(
                    true
                )
                expect(decoded).toBe(1)
                expect(
                    await store.stat(
                        asset.representations.find(item => item.kind === 'original')!.objectKey
                    )
                ).not.toBeNull()
            },
            {
                videoPoster: async () => {
                    decoded++
                    return new Blob([previewFixturePng(40, 30)])
                },
                onVideoReady: () => {
                    signalled++
                },
            }
        )
    })
    it('records one failed attempt without changing original readiness', async () => {
        await withFixture(
            async ({ media, projectId, subjectId }) => {
                const bytes = new Uint8Array(
                    await Bun.file(
                        new URL('./fixtures/video-h264.mp4', import.meta.url)
                    ).arrayBuffer()
                )
                const reservation = (await media.reserveUpload({
                    projectId,
                    subjectId,
                    originalFilename: 'video.mp4',
                    contentType: 'video/mp4',
                    expectedSize: bytes.length,
                }))!
                await media.upload({
                    projectId,
                    subjectId,
                    intentId: reservation.intent.id,
                    source: streamOf(bytes),
                })
                expect(
                    (
                        await media.finalizeUpload({
                            projectId,
                            subjectId,
                            intentId: reservation.intent.id,
                        })
                    ).kind
                ).toBe('ready')
                expect(await media.generateVideoPreviews(projectId, reservation.asset.id)).toBe(
                    false
                )
                expect(await media.listPendingVideoPreviews()).toEqual([])
                expect(
                    (await media.getAsset(projectId, reservation.asset.id, subjectId))!.asset.state
                ).toBe('ready')
                expect(
                    await media.openAssetContent(projectId, reservation.asset.id, subjectId)
                ).not.toBeNull()
            },
            {
                videoPoster: async () => {
                    throw new Error('Private decoder detail')
                },
            }
        )
    })
})

describe('upload metadata stripping', () => {
    async function uploadJpeg(
        media: ReturnType<typeof createMediaAssetStore>,
        projectId: string,
        subjectId: string,
        bytes: Uint8Array
    ) {
        const reservation = (await media.reserveUpload({
            projectId,
            subjectId,
            originalFilename: 'photo.jpg',
            contentType: 'image/jpeg',
            expectedSize: bytes.byteLength,
        }))!
        await media.upload({
            projectId,
            subjectId,
            intentId: reservation.intent.id,
            source: streamOf(bytes),
        })
        return media.finalizeUpload({
            projectId,
            subjectId,
            intentId: reservation.intent.id,
        })
    }

    async function storedOriginal(
        store: ReturnType<typeof createLocalMediaStore>,
        representation: { readonly objectKey: string }
    ): Promise<Uint8Array> {
        const opened = await store.open(representation.objectKey, {
            maxBytes: store.maxObjectBytes,
        })
        return new Uint8Array(await new Response(opened!.stream).arrayBuffer())
    }

    it('stores the cleaned bytes and records their size, hash, and dimensions', async () => {
        await withFixture(async ({ media, store, projectId, subjectId }) => {
            const bytes = await jpegWithGps(1)
            const result = await uploadJpeg(media, projectId, subjectId, bytes)
            expect(result.kind).toBe('ready')
            if (result.kind !== 'ready') return
            const representation = result.reservation.representation
            const stored = await storedOriginal(store, representation)
            expect(jpegHasExifSegment(stored)).toBe(false)
            expect(stored.byteLength).toBeLessThan(bytes.byteLength)
            expect(representation.byteSize).toBe(stored.byteLength)
            expect(representation.sha256).toBe(createHash('sha256').update(stored).digest('hex'))
            expect(representation.width).toBe(3)
            expect(representation.height).toBe(2)
        })
    })

    it('strips before the first write, so no stored byte carries metadata', async () => {
        await withFixture(async ({ media, store, projectId, subjectId }) => {
            const bytes = await jpegWithGps(1)
            const reservation = (await media.reserveUpload({
                projectId,
                subjectId,
                originalFilename: 'photo.jpg',
                contentType: 'image/jpeg',
                expectedSize: bytes.byteLength,
            }))!
            const uploaded = await media.upload({
                projectId,
                subjectId,
                intentId: reservation.intent.id,
                source: streamOf(bytes),
            })
            expect(uploaded.kind).toBe('uploaded')
            if (uploaded.kind !== 'uploaded') return

            // The object already holds the stripped bytes: no EXIF or GPS
            // segment waits in storage between the upload and its finalization.
            const stored = await storedOriginal(store, uploaded.reservation.representation)
            expect(jpegHasExifSegment(stored)).toBe(false)
            expect(stored.byteLength).toBeLessThan(bytes.byteLength)
            expect(uploaded.reservation.representation.byteSize).toBe(stored.byteLength)

            const result = await media.finalizeUpload({
                projectId,
                subjectId,
                intentId: reservation.intent.id,
            })
            expect(result.kind).toBe('ready')
            if (result.kind !== 'ready') return
            // Finalization records the stripped bytes, not the upload it received.
            expect(result.reservation.representation.byteSize).toBe(stored.byteLength)
            expect(result.reservation.representation.sha256).toBe(
                createHash('sha256').update(stored).digest('hex')
            )
        })
    })

    it('applies orientation before recording dimensions and deriving previews', async () => {
        await withFixture(async ({ media, store, projectId, subjectId }) => {
            const bytes = await jpegWithGps(6)
            const result = await uploadJpeg(media, projectId, subjectId, bytes)
            expect(result.kind).toBe('ready')
            if (result.kind !== 'ready') return
            const representation = result.reservation.representation
            expect(representation.width).toBe(2)
            expect(representation.height).toBe(3)
            const stored = await storedOriginal(store, representation)
            expect(jpegHasExifSegment(stored)).toBe(false)
            expect(representation.byteSize).toBe(stored.byteLength)
            expect(representation.sha256).toBe(createHash('sha256').update(stored).digest('hex'))
            const asset = (await media.getAsset(projectId, result.reservation.asset.id, subjectId))!
            const derived = asset.representations.filter(item => item.kind === 'derived')
            expect(derived.length).toBeGreaterThan(0)
            for (const item of derived) {
                expect(item.height!).toBeGreaterThan(item.width!)
            }
        })
    })

    it('keeps PNG frames when the animation starts past the inspection window', async () => {
        await withFixture(async ({ database, store, projectId, subjectId }) => {
            const media = createMediaAssetStore(database, store, {
                inspectionLimits: { maxHeaderBytes: 33, maxPixels: 100 },
            })
            // Two frames, red then green. The EXIF orientation comes before the animation control.
            const bytes = Buffer.from(
                'iVBORw0KGgoAAAANSUhEUgAAAAMAAAACCAIAAAASFvFNAAAAGmVYSWZJSSoACAAAAAEAEgEDAAEAAAAGAAAAAAAAALdIESkAAAAIYWNUTAAAAAIAAAAA842TcAAAABpmY1RMAAAAAAAAAAMAAAACAAAAAAAAAAAAAQACAAAxpQ3gAAAAEElEQVR4nGP4z8AAQQxwFgBB0gX7h/C5SAAAABpmY1RMAAAAAQAAAAMAAAACAAAAAAAAAAAAAQACAACq1uc0AAAAE2ZkQVQAAAACeJxjYPjPAEVwFgA72AX7fXEOPAAAAABJRU5ErkJggg==',
                'base64'
            )
            const reservation = (await media.reserveUpload({
                projectId,
                subjectId,
                originalFilename: 'frames.png',
            }))!
            const target = { projectId, subjectId, intentId: reservation.intent.id }
            await media.upload({ ...target, source: streamOf(bytes) })
            const result = await media.finalizeUpload(target)
            expect(result.kind).toBe('ready')
            if (result.kind !== 'ready') return
            const original = result.reservation.representation
            expect(original.isAnimated).toBe(true)
            const stored = await storedOriginal(store, original)
            // Only the EXIF chunk between the header and animation should be gone.
            expect(stored).toEqual(
                new Uint8Array(Buffer.concat([bytes.subarray(0, 33), bytes.subarray(71)]))
            )
        })
    })

    it('strips an animated WebP losslessly, keeping its frames', async () => {
        await withFixture(async ({ media, store, projectId, subjectId }) => {
            const bytes = await animatedWebpWithGps()
            const reservation = (await media.reserveUpload({
                projectId,
                subjectId,
                originalFilename: 'animation.webp',
                contentType: 'image/webp',
                expectedSize: bytes.byteLength,
            }))!
            await media.upload({
                projectId,
                subjectId,
                intentId: reservation.intent.id,
                source: streamOf(bytes),
            })
            const result = await media.finalizeUpload({
                projectId,
                subjectId,
                intentId: reservation.intent.id,
            })
            expect(result.kind).toBe('ready')
            if (result.kind !== 'ready') return
            const representation = result.reservation.representation
            expect(representation.isAnimated).toBe(true)
            const stored = await storedOriginal(store, representation)
            expect(webpChunkTypes(stored)).not.toContain('EXIF')
            expect(webpChunkTypes(stored)).toContain('ANMF')
            const flags = webpVp8xFlags(stored)
            expect(flags & 0x02).not.toBe(0)
            expect(flags & (0x08 | 0x04)).toBe(0)
            expect(representation.byteSize).toBe(stored.byteLength)
            expect(representation.sha256).toBe(createHash('sha256').update(stored).digest('hex'))
        })
    })

    it('fails visibly when a truncated image cannot be stripped', async () => {
        const failures: Array<{ readonly code: string; readonly source: string }> = []
        await withFixture(
            async ({ media, store, projectId, subjectId }) => {
                const bytes = await jpegWithGps(1)
                const truncated = bytes.subarray(0, Math.floor(bytes.byteLength * 0.6))
                const reservation = (await media.reserveUpload({
                    projectId,
                    subjectId,
                    originalFilename: 'photo.jpg',
                    contentType: 'image/jpeg',
                    expectedSize: truncated.byteLength,
                }))!
                const uploaded = await media.upload({
                    projectId,
                    subjectId,
                    intentId: reservation.intent.id,
                    source: streamOf(truncated),
                })
                expect(uploaded.kind).toBe('uploaded')
                // Fail closed before the first write: an image whose metadata
                // cannot be removed leaves nothing in storage to read.
                expect(await store.stat(reservation.representation.objectKey)).toBeNull()
                const result = await media.finalizeUpload({
                    projectId,
                    subjectId,
                    intentId: reservation.intent.id,
                })
                expect(result.kind).toBe('failed')
                if (result.kind === 'failed') {
                    expect(result.reservation.representation.failureCode).toBe(
                        'metadata_strip_failed'
                    )
                    expect(result.reservation.representation.failureMessage).toBe(
                        "This image's location data could not be removed"
                    )
                }
                expect(
                    failures.some(
                        failure =>
                            failure.code === 'metadata_strip_failed' && failure.source === 'media'
                    )
                ).toBe(true)
            },
            {
                onProcessingFailure: failure => {
                    failures.push(failure)
                },
            }
        )
    })
})

it('only accepts finished pictures as image layers, even for videos with thumbnails', async () => {
    await withFixture(
        async ({ database, media, projectId, subjectId }) => {
            const designs = createImageDesignStore(database)
            const reservation = (await media.reserveUpload({
                projectId,
                subjectId,
                originalFilename: 'clip.mp4',
            }))!
            const ids = [reservation.asset.id]
            expect(await designs.usableAssets(projectId, ids)).toEqual(new Set())
            const target = { projectId, subjectId, intentId: reservation.intent.id }
            const file = Bun.file(new URL('./fixtures/video-h264.mp4', import.meta.url))
            await media.upload({ ...target, source: file.stream() })
            expect((await media.finalizeUpload(target)).kind).toBe('ready')
            expect(await media.generateVideoPreviews(projectId, reservation.asset.id)).toBe(true)
            expect(await designs.usableAssets(projectId, ids)).toEqual(new Set())
        },
        { videoPoster: async () => new Blob([createPng()]) }
    )
})

it('keeps a picture that a design still draws, and names the design', async () => {
    await withFixture(async ({ database, media, projectId, subjectId }) => {
        const reservation = await media.reserveUpload({
            projectId,
            subjectId,
            originalFilename: 'tide.png',
        })
        const target = {
            projectId,
            subjectId,
            intentId: reservation?.intent.id ?? '',
        }
        await media.upload({ ...target, source: streamOf(createPng()) })
        await media.finalizeUpload(target)
        const assetId = reservation?.asset.id ?? ''
        const designs = createImageDesignStore(database)
        expect(await designs.usableAssets(projectId, [assetId, 'nowhere'])).toEqual(
            new Set([assetId])
        )
        const design = {
            id: 'design-1',
            projectId,
            name: 'Tide poster',
            documentJson: '{}',
            preview: null,
            previousJson: null,
            isTemplate: false,
            assetIds: [assetId],
            revision: 1,
            createdBy: null,
            updatedBy: null,
            createdAt: now,
            updatedAt: now,
        }
        await designs.save(design)
        expect(await media.getAssetUsage(projectId, assetId, subjectId)).toMatchObject({
            designs: [{ id: 'design-1', name: 'Tide poster' }],
        })
        expect(await media.requestDeletion(projectId, assetId, subjectId)).toEqual({
            kind: 'blocked',
            reason: 'referenced',
        })
        // Saved again without the picture, the design lets it go.
        await designs.save({ ...design, assetIds: [], revision: 2 })
        expect(await media.requestDeletion(projectId, assetId, subjectId)).toMatchObject({
            kind: 'requested',
        })
    })
})
