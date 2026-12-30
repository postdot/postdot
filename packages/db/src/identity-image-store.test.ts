import { describe, expect, it } from 'bun:test'
import { inflateSync } from 'node:zlib'

import { createAccessStore } from './access-store'
import { closeDatabase, createDatabase, type DatabaseHandle } from './client'
import {
    createIdentityImageStore,
    IdentityImageValidationError,
    identityImageMaxBytes,
    identityImageMaxDimension,
    isSvgImageBytes,
    normalizeIdentityWebsiteUrl,
    processIdentityImage,
    sniffIdentityImageFormat,
} from './identity-image-store'
import { createManualStore } from './manual-store'
import { loadPortableMigrations, runPortableMigrations } from './sql/migrator'
import { describeSchema } from './sql/schema-introspection'
import { closeTestDatabase, openTestDatabase } from './testing'

const onePixelPng = Uint8Array.from(
    Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aX1sAAAAASUVORK5CYII=',
        'base64'
    )
)

const onePixelGif = Uint8Array.from(
    // cspell:disable-next-line
    Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64')
)

async function createLargePng(width: number, height: number): Promise<Uint8Array> {
    return new Uint8Array(
        await new Bun.Image(onePixelPng).resize(width, height, { fit: 'fill' }).png().bytes()
    )
}

async function createJpeg(width: number, height: number): Promise<Uint8Array> {
    return new Uint8Array(
        await new Bun.Image(onePixelPng).resize(width, height, { fit: 'fill' }).jpeg().bytes()
    )
}

async function createWebp(width: number, height: number): Promise<Uint8Array> {
    return new Uint8Array(
        await new Bun.Image(onePixelPng).resize(width, height, { fit: 'fill' }).webp().bytes()
    )
}

function createDibIco(width: number, height: number, bitsPerPixel: 8 | 24 | 32 = 32): Uint8Array {
    const paletteSize = bitsPerPixel === 8 ? 4 : 0
    const rowStride = Math.ceil((width * bitsPerPixel) / 32) * 4
    const maskStride = Math.ceil(width / 32) * 4
    const xorSize = rowStride * height
    const andSize = maskStride * height
    const dibSize = 40 + paletteSize + xorSize + andSize
    const total = 6 + 16 + dibSize
    const out = new Uint8Array(total)
    const view = new DataView(out.buffer)

    // ICO directory header
    view.setUint16(0, 0, true)
    view.setUint16(2, 1, true)
    view.setUint16(4, 1, true)

    // ICO directory entry
    out[6] = width >= 256 ? 0 : width
    out[7] = height >= 256 ? 0 : height
    out[8] = 0
    out[9] = 0
    view.setUint16(10, 1, true)
    view.setUint16(12, bitsPerPixel, true)
    view.setUint32(14, dibSize, true)
    view.setUint32(18, 22, true)

    // Bitmap info header
    const dibOffset = 22
    view.setUint32(dibOffset, 40, true)
    view.setInt32(dibOffset + 4, width, true)
    view.setInt32(dibOffset + 8, height * 2, true)
    view.setUint16(dibOffset + 12, 1, true)
    view.setUint16(dibOffset + 14, bitsPerPixel, true)
    view.setUint32(dibOffset + 16, 0, true)
    view.setUint32(dibOffset + 20, xorSize, true)

    const bitmapStart = dibOffset + 40
    if (bitsPerPixel === 8) {
        view.setUint32(dibOffset + 32, 1, true)
        out.set([0x40, 0x80, 0xc0, 0], bitmapStart)
    } else {
        const pixelSize = bitsPerPixel / 8
        for (let y = 0; y < height; y++) {
            for (let x = 0; x < width; x++) {
                out.set(
                    [0x40, 0x80, 0xc0, 0xff].slice(0, pixelSize),
                    bitmapStart + y * rowStride + x * pixelSize
                )
            }
        }
    }

    return out
}

async function firstRowAlpha(image: Uint8Array) {
    const png = await new Bun.Image(image).png().buffer()
    expect(png.readUInt32BE(16)).toBe(2)
    expect(png.readUInt32BE(20)).toBe(2)
    expect([png[24], png[25]]).toEqual([8, 6])
    const chunks: Buffer[] = []
    for (let offset = 8; offset < png.length;) {
        const size = png.readUInt32BE(offset)
        // cspell:ignore IDAT
        if (png.toString('ascii', offset + 4, offset + 8) === 'IDAT') {
            chunks.push(png.subarray(offset + 8, offset + 8 + size))
        }
        offset += 12 + size
    }
    const pixels = inflateSync(Buffer.concat(chunks))
    const left = pixels[4]!
    // On the first row there are no upper neighbors. Undo any left prediction.
    const filter = pixels[0]!
    const prediction = filter === 1 || filter === 4 ? left : filter === 3 ? left >>> 1 : 0
    return [left, (pixels[8]! + prediction) & 0xff]
}

async function seedOwner(database: DatabaseHandle, id = 'user-1') {
    await database.sql
        .statement('insert into "user" (id, name, email) values (?1, ?2, ?3)')
        .run(id, 'Owner', `${id}@postdot.local`)
}

describe('identity image migration and store', () => {
    it('preserves ICO transparency from pixel alpha and the legacy mask', async () => {
        const alphaIcon = createDibIco(8, 8)
        const maskedIcon = alphaIcon.slice()
        const firstPixel = 22 + 40
        const maskStart = firstPixel + 8 * 8 * 4

        alphaIcon[firstPixel + 3] = 0
        for (let offset = firstPixel + 3; offset < maskStart; offset += 4) {
            maskedIcon[offset] = 0
        }
        maskedIcon[maskStart] = 0x80

        const alpha = await processIdentityImage(alphaIcon)
        const masked = await processIdentityImage(maskedIcon)
        const opaque = await processIdentityImage(createDibIco(8, 8))

        expect(masked.bytes).toEqual(alpha.bytes)
        // cspell:ignore ALPH
        expect(Buffer.from(alpha.bytes).includes('ALPH')).toBe(true)
        expect(Buffer.from(opaque.bytes).includes('ALPH')).toBe(false)
    })

    it.each([8, 24] as const)('preserves the mask in %i-bit ICO bitmaps', async bitsPerPixel => {
        const icon = createDibIco(2, 2, bitsPerPixel)
        // The final mask row is at the top of the bottom-up bitmap.
        icon[icon.length - 4] = 0x80
        const image = await processIdentityImage(icon)
        expect(await firstRowAlpha(image.bytes)).toEqual([0, 255])
    })

    it('preserves pixel alpha when normalizing transparent PNG and WebP input', async () => {
        // A 2×2 RGBA PNG with a transparent left pixel and opaque right pixel in each row.
        const png = Buffer.from(
            // cspell:disable-next-line
            'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAEklEQVR4nGNgAIIDDQ7/GWAMACKHBP9q93HfAAAAAElFTkSuQmCC',
            'base64'
        )
        const webp = await new Bun.Image(png).webp({ lossless: true }).bytes()
        for (const input of [png, webp]) {
            const image = await processIdentityImage(input)
            expect(await firstRowAlpha(image.bytes)).toEqual([0, 255])
        }
    })

    it('applies 0004_identity_images additively and remains idempotent', async () => {
        const database = createDatabase(':memory:')
        try {
            const migrations = loadPortableMigrations()
            const index0004 = migrations.findIndex(
                migration => migration.name === 'identity_images'
            )
            const before0004 = migrations.slice(0, index0004)
            const migration0004 = migrations[index0004]!
            expect(migration0004.name).toBe('identity_images')

            await runPortableMigrations(database, before0004)
            const schemaBefore = await describeSchema(database)

            await runPortableMigrations(database, migrations)
            const schemaAfter = await describeSchema(database)
            expect(schemaAfter.tables.identity_images).toBeDefined()
            expect(schemaAfter.tables.projects?.columns.website_url).toBeDefined()
            expect(schemaAfter.tables.workspaces?.columns.image_url).toBeDefined()
            expect(schemaAfter.tables.channels?.columns.image_source).toBeDefined()

            for (const [table, definition] of Object.entries(schemaBefore.tables)) {
                for (const [column, shape] of Object.entries(definition.columns)) {
                    expect(schemaAfter.tables[table]?.columns[column]).toEqual(shape)
                }
            }
            expect((await runPortableMigrations(database, migrations)).applied).toEqual([])
            expect(await describeSchema(database)).toEqual(schemaAfter)
        } finally {
            closeDatabase(database)
        }
    })

    it('sniffs, resizes to a square <= 256 px, and re-encodes PNG, JPEG, WebP, GIF, and ICO while rejecting SVG and oversized inputs', async () => {
        const largePng = await createLargePng(600, 320)
        expect(sniffIdentityImageFormat(largePng)).toBe('image/png')
        const processedPng = await processIdentityImage(largePng)
        expect(processedPng.contentType).toBe('image/webp')
        expect(processedPng.width).toBe(identityImageMaxDimension)
        expect(processedPng.height).toBe(identityImageMaxDimension)
        expect(processedPng.imageUrl).toBe(`/api/identity-images/${processedPng.sha256}`)

        const jpeg = await createJpeg(64, 48)
        expect(sniffIdentityImageFormat(jpeg)).toBe('image/jpeg')
        const processedJpeg = await processIdentityImage(jpeg)
        expect(processedJpeg.width).toBe(64)
        expect(processedJpeg.height).toBe(64)

        const webp = await createWebp(40, 40)
        expect(sniffIdentityImageFormat(webp)).toBe('image/webp')
        expect((await processIdentityImage(webp)).contentType).toBe('image/webp')

        expect(sniffIdentityImageFormat(onePixelGif)).toBe('image/gif')
        expect((await processIdentityImage(onePixelGif)).width).toBe(1)

        const dibIco = createDibIco(32, 32)
        expect(sniffIdentityImageFormat(dibIco)).toBe('image/x-icon')
        const processedIco = await processIdentityImage(dibIco)
        expect(processedIco.width).toBe(32)
        expect(processedIco.height).toBe(32)
        expect(processedIco.contentType).toBe('image/webp')

        const svgBytes = new TextEncoder().encode(
            '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"></svg>'
        )
        expect(() => sniffIdentityImageFormat(svgBytes)).toThrow(IdentityImageValidationError)
        try {
            sniffIdentityImageFormat(svgBytes)
        } catch (error) {
            expect((error as IdentityImageValidationError).code).toBe('identity_image_format')
        }

        const oversized = new Uint8Array(identityImageMaxBytes + 1)
        oversized.set(onePixelPng, 0)
        expect(() => sniffIdentityImageFormat(oversized)).toThrow(IdentityImageValidationError)
        try {
            sniffIdentityImageFormat(oversized)
        } catch (error) {
            expect((error as IdentityImageValidationError).code).toBe('identity_image_size')
        }
    })

    it('detects SVG by document prolog and ignores raster metadata', () => {
        const encode = (text: string) => new TextEncoder().encode(text)
        // Raster magic wins even when SVG markup appears in metadata text.
        const pngWithSvgText = new Uint8Array(onePixelPng.length + 32)
        pngWithSvgText.set(onePixelPng, 0)
        pngWithSvgText.set(encode('<svg xmlns="x"></svg>'), onePixelPng.length)
        expect(isSvgImageBytes(pngWithSvgText)).toBe(false)
        expect(sniffIdentityImageFormat(pngWithSvgText)).toBe('image/png')
        const jpegWithSvgText = Uint8Array.from(
            Buffer.concat([
                Buffer.from([0xff, 0xd8, 0xff, 0xe0]),
                Buffer.from('<svg xmlns="x"></svg>'),
            ])
        )
        expect(isSvgImageBytes(jpegWithSvgText)).toBe(false)
        expect(sniffIdentityImageFormat(jpegWithSvgText)).toBe('image/jpeg')

        // SVG documents may open with an XML declaration, comments or a doctype.
        expect(isSvgImageBytes(encode('<svg xmlns="http://www.w3.org/2000/svg"/>'))).toBe(true)
        expect(
            isSvgImageBytes(
                encode('<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg"/>')
            )
        ).toBe(true)
        expect(
            isSvgImageBytes(encode('<!-- icon -->\n<svg xmlns="http://www.w3.org/2000/svg"/>'))
        ).toBe(true)
        expect(
            isSvgImageBytes(
                encode(
                    '<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" ' +
                        '"http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd"><svg/>'
                )
            )
        ).toBe(true)
        expect(isSvgImageBytes(encode('<?xml version="1.0"?><html></html>'))).toBe(false)
        expect(isSvgImageBytes(encode('plain text mentioning <svg later'))).toBe(false)
    })

    it('normalizes website URLs and rejects non-HTTP(S) schemes or credentials', () => {
        expect(normalizeIdentityWebsiteUrl('example.com/blog')).toBe('https://example.com/blog')
        expect(normalizeIdentityWebsiteUrl('https://postdot.example/')).toBe(
            'https://postdot.example/'
        )
        expect(normalizeIdentityWebsiteUrl('   ')).toBeNull()
        expect(normalizeIdentityWebsiteUrl(null)).toBeNull()
        expect(() => normalizeIdentityWebsiteUrl('javascript:alert(1)')).toThrow(
            IdentityImageValidationError
        )
        expect(() => normalizeIdentityWebsiteUrl('https://user:pass@example.com')).toThrow(
            IdentityImageValidationError
        )
    })

    it('sets and clears websiteUrl and identity images per project, workspace, and channel with deduplicated storage cleanup', async () => {
        const { database } = await openTestDatabase()
        try {
            await seedOwner(database, 'user-1')
            const accessStore = createAccessStore(database)
            await accessStore.claimFirstAccount({ userId: 'user-1' })
            const workspace = (await accessStore.getDefaultWorkspace())!
            expect(workspace.websiteUrl).toBeNull()
            expect(workspace.imageUrl).toBeNull()
            expect(workspace.imageSource).toBeNull()

            const manualStore = createManualStore(database)
            const { project } = await manualStore.createProject({
                name: 'Editorial',
                workspaceId: workspace.id,
                subjectId: 'user-1',
                displayName: 'Owner',
            })
            expect(project.websiteUrl).toBeNull()
            expect(project.imageUrl).toBeNull()
            expect(project.imageSource).toBeNull()

            const channel = (await manualStore.createChannel({
                projectId: project.id,
                subjectId: 'user-1',
                name: 'Company Blog',
            }))!
            expect(channel.websiteUrl).toBeNull()
            expect(channel.imageUrl).toBeNull()
            expect(channel.imageSource).toBeNull()

            const identityStore = createIdentityImageStore(database)
            const faviconBytes = await createLargePng(48, 48)
            const uploadedBytes = await createJpeg(128, 128)

            // 1. Set project website with resolved favicon
            expect(
                await identityStore.setProjectWebsite({
                    projectId: project.id,
                    websiteUrl: 'https://blog.example.com',
                    faviconBytes,
                })
            ).toBe(true)

            let updatedProject = (await manualStore.listProjects('user-1'))[0]!
            expect(updatedProject.websiteUrl).toBe('https://blog.example.com/')
            expect(updatedProject.imageSource).toBe('favicon')
            expect(updatedProject.imageUrl).toMatch(/^\/api\/identity-images\/[0-9a-f]{64}$/)
            const faviconSha = updatedProject.imageUrl!.split('/').at(-1)!
            expect(await identityStore.open(faviconSha)).not.toBeNull()

            // 2. Upload an explicit project image -> overrides favicon
            const uploaded = await identityStore.setProjectImage({
                projectId: project.id,
                bytes: uploadedBytes,
                source: 'upload',
            })
            expect(uploaded).not.toBeNull()
            updatedProject = (await manualStore.getProject(project.id))!
            expect(updatedProject.imageUrl).toBe(uploaded!.imageUrl)
            expect(updatedProject.imageSource).toBe('upload')
            // Previous favicon is unreferenced and cleaned up automatically
            expect(await identityStore.open(faviconSha)).toBeNull()

            // 3. Updating website when explicit image is set preserves explicit image
            await identityStore.setProjectWebsite({
                projectId: project.id,
                websiteUrl: 'https://news.example.com',
                faviconBytes,
            })
            updatedProject = (await manualStore.getProject(project.id))!
            expect(updatedProject.websiteUrl).toBe('https://news.example.com/')
            expect(updatedProject.imageUrl).toBe(uploaded!.imageUrl)
            expect(updatedProject.imageSource).toBe('upload')

            // 4. Removing project image clears imageUrl/imageSource and deletes unreferenced blob
            expect(await identityStore.removeProjectImage(project.id)).toBe(true)
            updatedProject = (await manualStore.getProject(project.id))!
            expect(updatedProject.imageUrl).toBeNull()
            expect(updatedProject.imageSource).toBeNull()
            expect(await identityStore.open(uploaded!.sha256)).toBeNull()

            // 5. Workspace website and image
            await identityStore.setWorkspaceWebsite({
                workspaceId: workspace.id,
                websiteUrl: 'https://workspace.example.com',
                faviconBytes,
            })
            let updatedWorkspace = (await accessStore.getWorkspace(workspace.id))!
            expect(updatedWorkspace.websiteUrl).toBe('https://workspace.example.com/')
            expect(updatedWorkspace.imageSource).toBe('favicon')
            expect(updatedWorkspace.imageUrl).not.toBeNull()

            await identityStore.setWorkspaceWebsite({
                workspaceId: workspace.id,
                websiteUrl: null,
            })
            updatedWorkspace = (await accessStore.getWorkspace(workspace.id))!
            expect(updatedWorkspace.websiteUrl).toBeNull()
            expect(updatedWorkspace.imageUrl).toBeNull()
            expect(updatedWorkspace.imageSource).toBeNull()

            // 6. Channel website and image (bumps revision)
            await identityStore.setChannelWebsite({
                channelId: channel.id,
                projectId: project.id,
                expectedRevision: channel.revision,
                websiteUrl: 'https://social.example.com/@postdot',
                faviconBytes,
            })
            let updatedChannel = (await manualStore.listChannels(project.id, 'user-1'))![0]!
            expect(updatedChannel.websiteUrl).toBe('https://social.example.com/@postdot')
            expect(updatedChannel.imageSource).toBe('favicon')
            expect(updatedChannel.revision).toBe(channel.revision + 1)

            await identityStore.removeChannelImage({
                channelId: channel.id,
                projectId: project.id,
                expectedRevision: updatedChannel.revision,
            })
            updatedChannel = (await manualStore.listChannels(project.id, 'user-1'))![0]!
            expect(updatedChannel.imageUrl).toBeNull()
            expect(updatedChannel.imageSource).toBeNull()
            expect(updatedChannel.websiteUrl).toBe('https://social.example.com/@postdot')
            expect(updatedChannel.revision).toBe(channel.revision + 2)
        } finally {
            await closeTestDatabase(database)
        }
    })
})

it('merges concurrent website and image changes and checks authorization after processing', async () => {
    const { database } = await openTestDatabase()
    try {
        await seedOwner(database)
        const access = createAccessStore(database)
        await access.claimFirstAccount({ userId: 'user-1' })
        const workspace = (await access.getDefaultWorkspace())!
        const manual = createManualStore(database)
        const { project } = await manual.createProject({
            name: 'Concurrent identity',
            workspaceId: workspace.id,
            subjectId: 'user-1',
            displayName: 'Owner',
        })
        const store = createIdentityImageStore(database)
        const bytes = await createLargePng(512, 256)
        await Promise.all([
            store.setProjectImage({ projectId: project.id, bytes, source: 'upload' }),
            store.setProjectWebsite({
                projectId: project.id,
                websiteUrl: 'https://new.example.com',
            }),
        ])
        const saved = await store.getProjectIdentity(project.id)
        expect(saved).toMatchObject({
            websiteUrl: 'https://new.example.com/',
            imageSource: 'upload',
        })
        expect(saved?.imageUrl).toMatch(/^\/api\/identity-images\/[a-f0-9]{64}$/)
        let checked = false
        await expect(
            store.setProjectImage({
                projectId: project.id,
                bytes,
                source: 'upload',
                authorize: async () => {
                    checked = true
                    return false
                },
            })
        ).rejects.toMatchObject({ code: 'forbidden' })
        expect(checked).toBe(true)
        expect(await store.getProjectIdentity(project.id)).toEqual(saved)
    } finally {
        await closeTestDatabase(database)
    }
})

it('refuses compressed images whose canvas exceeds the decoder pixel budget', async () => {
    const bomb = new Uint8Array(onePixelPng)
    const view = new DataView(bomb.buffer)
    view.setUint32(16, 100_000)
    view.setUint32(20, 100_000)
    // Recompute the IHDR CRC so refusal exercises the dimension guard, not checksum validation.
    let crc = 0xffffffff
    for (const value of bomb.subarray(12, 29)) {
        crc ^= value
        for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0)
    }
    view.setUint32(29, (crc ^ 0xffffffff) >>> 0)
    await expect(processIdentityImage(bomb)).rejects.toMatchObject({
        code: 'identity_image_format',
    })
})

it('records project.renamed even when the renaming manager has no direct project actor row', async () => {
    const { database } = await openTestDatabase()
    try {
        await seedOwner(database, 'owner-1')
        const accessStore = createAccessStore(database)
        await accessStore.claimFirstAccount({ userId: 'owner-1' })
        const workspace = (await accessStore.getDefaultWorkspace())!
        const manualStore = createManualStore(database)
        const { project } = await manualStore.createProject({
            name: 'Editorial',
            workspaceId: workspace.id,
            subjectId: 'owner-1',
            displayName: 'Owner',
        })
        const store = createIdentityImageStore(database)

        const renamed = await store.rename({
            kind: 'project',
            id: project.id,
            name: 'Brand Studio',
            userId: 'workspace-admin-2',
            authorize: async () => true,
        })
        expect(renamed).toBe(true)

        const events = await database.sql
            .statement<{ action: string; metadataJson: string | null }, [string]>(
                `select action, metadata_json as metadataJson
                 from audit_events
                 where project_id = ?1 and action = 'project.renamed'`
            )
            .all(project.id)
        expect(events).toHaveLength(1)
        expect(JSON.parse(events[0]!.metadataJson ?? '{}')).toMatchObject({
            from: 'Editorial',
            to: 'Brand Studio',
            actorSubjectId: 'workspace-admin-2',
        })
    } finally {
        await closeTestDatabase(database)
    }
})
