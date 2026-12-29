import {
    checkImageDesignName,
    imageDesignDocumentMaxLength,
    imageDesignLimit,
    imageDesignPreviewMaxLength,
} from '@postdot/core'
import type {
    AccessStore,
    AssistantMemoryStore,
    ImageDesignStore,
    MediaAssetReference,
    MediaAssetStore,
} from '@postdot/db'
import { RendererError, type DesignRenderer, type RenderFormat } from '@postdot/design-renderer'
import {
    applyChanges,
    createBlankDocument,
    DesignChangeError,
    parseDocument,
    placeLayers,
    type DesignChange,
    type ImageDocument,
    type Layer,
} from '@postdot/image-model'

import {
    DesignFileError,
    readDesignFile,
    writeDesignFile,
    type DesignFilePicture,
} from './image-design-file'

export class ImageDesignError extends Error {
    constructor(
        readonly status: 400 | 403 | 404 | 409 | 503,
        readonly code: string,
        message: string
    ) {
        super(message)
    }
}

export interface ImageDesignChanges {
    readonly name?: string
    /** The editor's document, as JSON. */
    readonly document?: string
    /** A small picture of it, in base64. */
    readonly preview?: string | null
    readonly isTemplate?: boolean
}

/** What the pictures of one design may hold together, once decoded and as files. */
const MAX_PIXELS = 80_000_000
const MAX_BYTES = 80 * 1024 * 1024
/** The pictures, the document, and room for what an archive writes around them. */
export const designFileMaxBytes = MAX_BYTES + 4 * 1024 * 1024

const invalid = (message: string) => new ImageDesignError(400, 'image_design_invalid', message)
const missing = () => new ImageDesignError(404, 'not_found', 'Design not found.')

/** What a preview is, from its first bytes: the name a client gives it proves nothing. */
export function previewContentType(bytes: Uint8Array): string | null {
    const starts = (...signature: number[]) =>
        signature.every((byte, index) => bytes[index] === byte)
    if (starts(0x89, 0x50, 0x4e, 0x47)) return 'image/png'
    if (starts(0xff, 0xd8, 0xff)) return 'image/jpeg'
    if (starts(0x52, 0x49, 0x46, 0x46) && bytes[8] === 0x57 && bytes[9] === 0x45)
        return 'image/webp'
    return null
}

function checkedPreview(value: string): string {
    if (value.length > imageDesignPreviewMaxLength || !/^[A-Za-z0-9+/]+={0,2}$/.test(value))
        throw invalid('The preview is not a small picture.')
    if (previewContentType(Buffer.from(value, 'base64')) === null)
        throw invalid('The preview is not a small picture.')
    return value
}

/** Reads a document as the editor would, and refuses one the editor would cut. */
function checkedDocument(value: string): ImageDocument {
    if (value.length > imageDesignDocumentMaxLength) throw invalid('The design is too large.')
    let input: unknown
    try {
        input = JSON.parse(value)
    } catch {
        throw invalid('The design is not readable.')
    }
    const document = parseDocument(input)
    const layers = (input as { readonly layers?: unknown } | null)?.layers
    if (document === null || !Array.isArray(layers) || layers.length !== document.layers.length)
        throw invalid('The design is not readable.')
    return document
}

const picturesOf = (document: ImageDocument) => [
    ...new Set(document.layers.flatMap(layer => (layer.kind === 'image' ? [layer.assetId] : []))),
]

/**
 * What the image editor keeps to be continued. Whoever may add pictures to the project may
 * keep designs; whoever reads the project may open them.
 */
export function createImageDesignService({
    store,
    access,
    context,
    active,
    media,
    renderer: installed,
    drawing = async () => true,
    now = Date.now,
}: {
    store: ImageDesignStore
    access: Pick<
        AccessStore,
        'canAccessProject' | 'isInstanceAdmin' | 'getProjectWorkspaceId' | 'canManageWorkspace'
    >
    context: Pick<AssistantMemoryStore, 'projectName'>
    active: (projectId: string) => Promise<boolean>
    media?: Pick<
        MediaAssetStore,
        'getAsset' | 'openAssetContent' | 'reserveUpload' | 'upload' | 'finalizeUpload'
    >
    /** Without it, designs can be kept and changed, but not seen or exported from here. */
    renderer?: DesignRenderer
    /** An administrator may turn drawing off while the server runs. */
    drawing?: () => Promise<boolean>
    now?: () => number
}) {
    async function canManage(userId: string, projectId: string) {
        if (!(await active(projectId))) return false
        if (await access.canAccessProject(projectId, userId, 'editor')) return true
        const workspaceId = await access.getProjectWorkspaceId(projectId)
        return workspaceId !== null && (await access.canManageWorkspace(workspaceId, userId))
    }

    async function canRead(userId: string, projectId: string) {
        return (
            (await context.projectName(projectId)) !== null &&
            ((await access.canAccessProject(projectId, userId)) ||
                (await access.isInstanceAdmin(userId)) ||
                (await canManage(userId, projectId)))
        )
    }

    async function requireReader(userId: string, projectId: string) {
        if (!(await canRead(userId, projectId)))
            throw new ImageDesignError(404, 'not_found', 'Project not found.')
    }

    async function requireManager(userId: string, projectId: string) {
        await requireReader(userId, projectId)
        if (!(await canManage(userId, projectId)))
            throw new ImageDesignError(403, 'forbidden', 'Ask a project editor to save designs.')
    }

    /** The library shows a design changed without a screen as it is now. Not worth an error. */
    async function refreshPreview(userId: string, projectId: string, id: string) {
        if ((await rendererNow()) === undefined) return
        try {
            const { bytes, design } = await picture(userId, projectId, id, {
                format: 'webp',
                edge: 480,
            })
            const preview = Buffer.from(bytes).toString('base64')
            if (preview.length <= imageDesignPreviewMaxLength)
                await store.setPreview(projectId, id, preview, design.revision)
        } catch (error) {
            if (!(error instanceof ImageDesignError)) throw error
        }
    }

    /** The bytes of the pictures of a design, within what a renderer can hold. */
    async function picturesFor(userId: string, projectId: string, document: ImageDocument) {
        const images: [string, Uint8Array][] = []
        let bytes = 0
        let pixels = 0
        for (const assetId of picturesOf(document)) {
            const reference = await media?.getAsset(projectId, assetId, userId)
            const original = reference?.representations.find(({ kind }) => kind === 'original')
            pixels += (original?.width ?? 0) * (original?.height ?? 0)
            bytes += original?.byteSize ?? 0
            if (pixels > MAX_PIXELS || bytes > MAX_BYTES)
                throw new ImageDesignError(
                    409,
                    'image_design_too_heavy',
                    'The pictures of this design are too large to draw on the server.'
                )
            const content = await media?.openAssetContent(projectId, assetId, userId)
            if (content) images.push([assetId, await new Response(content.stream).bytes()])
        }
        return images
    }

    const rendererNow = async () =>
        installed !== undefined && (await drawing()) ? installed : undefined

    const asked = async <T>(work: (renderer: DesignRenderer) => Promise<T>): Promise<T> => {
        const renderer = await rendererNow()
        if (renderer === undefined)
            throw new ImageDesignError(
                503,
                'image_design_renderer_unavailable',
                'This installation does not draw designs on the server.'
            )
        try {
            return await work(renderer)
        } catch (error) {
            if (!(error instanceof RendererError)) throw error
            throw error.reason === 'failed'
                ? new ImageDesignError(
                      409,
                      'image_design_not_drawn',
                      'The design could not be drawn.'
                  )
                : new ImageDesignError(
                      503,
                      'image_design_renderer_unavailable',
                      'The renderer is busy or stopped. Try again in a moment.'
                  )
        }
    }

    async function picture(
        userId: string,
        projectId: string,
        id: string,
        { format, edge }: { readonly format: RenderFormat; readonly edge?: number }
    ) {
        await requireReader(userId, projectId)
        const found = await store.get(projectId, id)
        if (found === null) throw missing()
        const document = checkedDocument(found.documentJson)
        const images = await picturesFor(userId, projectId, document)
        const drawn = await asked(draw =>
            draw.render({
                document: found.documentJson,
                images,
                format,
                ...(edge === undefined ? {} : { edge }),
            })
        )
        return { ...drawn, design: found.design }
    }

    /** Adds a picture to the library of the project, ready to be used. */
    async function addPicture(
        userId: string,
        projectId: string,
        { name, contentType, bytes }: DesignFilePicture
    ): Promise<MediaAssetReference> {
        const library = media
        if (library === undefined)
            throw new ImageDesignError(503, 'media_unavailable', 'Media storage is not available.')
        const reservation = await library.reserveUpload({
            projectId,
            subjectId: userId,
            originalFilename: name,
            contentType,
            expectedSize: bytes.byteLength,
        })
        if (reservation === null) throw missing()
        const target = { projectId, subjectId: userId, intentId: reservation.intent.id }
        await library.upload({
            ...target,
            source: new Blob([bytes as Uint8Array<ArrayBuffer>]).stream(),
        })
        await library.finalizeUpload(target)
        const stored = await library.getAsset(projectId, reservation.asset.id, userId)
        if (stored === null || stored.asset.state !== 'ready')
            throw new ImageDesignError(
                409,
                'image_design_not_drawn',
                `${name} could not be added to the library.`
            )
        return stored
    }

    /** Applies changes, fits the texts and settles what is placed by edges and middles. */
    async function changed(document: ImageDocument, changes: readonly DesignChange[]) {
        // Without a renderer, the height of a text is a fair guess and its width stays.
        const guess = (layer: Layer) =>
            layer.kind === 'text'
                ? layer.text.split('\n').length * layer.fontSize * layer.lineHeight
                : layer.height
        try {
            const next = applyChanges(document, changes, guess)
            const renderer = await rendererNow()
            const measured =
                renderer === undefined
                    ? null
                    : await asked(draw => draw.measure({ document: JSON.stringify(next.document) }))
            const fitted = measured === null ? next.document : checkedDocument(measured.document)
            const heights = new Map(measured?.boxes.map(box => [box.id, box.height]))
            const heightOf = (layer: Layer) => heights.get(layer.id) ?? guess(layer)
            const placed = placeLayers(fitted, next.places, heightOf)
            const boxes = placed.layers.map(layer => ({
                id: layer.id,
                kind: layer.kind,
                x: layer.x,
                y: layer.y,
                width: layer.width,
                height: heightOf(layer),
            }))
            return { document: placed, added: next.added, boxes }
        } catch (error) {
            if (!(error instanceof DesignChangeError)) throw error
            throw invalid(`Change ${error.index + 1}: ${error.message}. Nothing was changed.`)
        }
    }

    const service = {
        canManage,
        canRead,
        picture,
        /** Changes a design, or begins one, by gestures instead of a whole document. */
        async change(
            userId: string,
            projectId: string,
            input: {
                readonly name?: string
                /** Another design to begin from, a template for example. */
                readonly from?: string
                readonly changes: readonly DesignChange[]
            },
            previous?: { readonly id: string; readonly revision: number }
        ) {
            await requireManager(userId, projectId)
            const current = previous === undefined ? null : await store.get(projectId, previous.id)
            if (previous !== undefined && current === null) throw missing()
            const start =
                input.from === undefined ? current : await store.get(projectId, input.from)
            if (input.from !== undefined && start === null) throw missing()
            const before =
                start === null ? createBlankDocument() : checkedDocument(start.documentJson)
            const next = await changed(before, input.changes)
            const design = await service.save(
                userId,
                projectId,
                {
                    ...(input.name === undefined ? {} : { name: input.name }),
                    document: JSON.stringify(next.document),
                },
                previous
            )
            await refreshPreview(userId, projectId, design.id)
            return { design, added: next.added, page: next.document.page, layers: next.boxes }
        },
        /** Goes back to the version before the last change. Doing it twice changes nothing. */
        async undo(userId: string, projectId: string, id: string, revision: number) {
            await requireManager(userId, projectId)
            const current = await store.get(projectId, id)
            if (current === null) throw missing()
            if (current.previousJson === null)
                throw new ImageDesignError(
                    409,
                    'image_design_nothing_to_undo',
                    'This design has no earlier version.'
                )
            const design = await service.save(
                userId,
                projectId,
                { document: current.previousJson },
                { id, revision }
            )
            await refreshPreview(userId, projectId, id)
            return design
        },
        /** Adds the design to the media library, as a picture that can be posted. */
        async export(
            userId: string,
            projectId: string,
            id: string,
            options: { readonly format: Exclude<RenderFormat, 'svg'>; readonly edge?: number }
        ): Promise<MediaAssetReference> {
            await requireManager(userId, projectId)
            const drawn = await picture(userId, projectId, id, options)
            return addPicture(userId, projectId, {
                name: `${drawn.design.name}.${options.format === 'jpeg' ? 'jpg' : options.format}`,
                contentType: `image/${options.format}`,
                bytes: drawn.bytes,
            })
        },
        /** The design and its pictures in one file, which `open` reads anywhere. */
        async file(userId: string, projectId: string, id: string) {
            await requireReader(userId, projectId)
            const found = await store.get(projectId, id)
            if (found === null) throw missing()
            const document = checkedDocument(found.documentJson)
            const pictures = new Map<string, DesignFilePicture>()
            for (const [assetId, bytes] of await picturesFor(userId, projectId, document)) {
                const reference = await media?.getAsset(projectId, assetId, userId)
                const original = reference?.representations.find(({ kind }) => kind === 'original')
                pictures.set(assetId, {
                    name: reference?.asset.originalFilename ?? 'picture',
                    contentType:
                        original?.detectedContentType ?? original?.declaredContentType ?? '',
                    bytes,
                })
            }
            if (picturesOf(document).some(assetId => !pictures.has(assetId)))
                throw new ImageDesignError(
                    409,
                    'image_design_media_missing',
                    'A picture of the design is no longer in the library.'
                )
            const { name, isTemplate } = found.design
            return {
                name,
                bytes: await writeDesignFile({
                    name,
                    isTemplate,
                    document: found.documentJson,
                    pictures,
                }),
            }
        },
        /** Adds the design of a file to the project, and its pictures to the library. */
        async open(userId: string, projectId: string, bytes: Uint8Array) {
            await requireManager(userId, projectId)
            const file = await readDesignFile(bytes).catch((error: unknown) => {
                throw error instanceof DesignFileError ? invalid(error.message) : error
            })
            const document = checkedDocument(file.document)
            const wanted = picturesOf(document)
            if (wanted.some(assetId => !file.pictures.has(assetId)))
                throw invalid('A picture of the design is missing from the file.')
            const added = new Map<string, string>()
            for (const assetId of wanted)
                added.set(
                    assetId,
                    (await addPicture(userId, projectId, file.pictures.get(assetId)!)).asset.id
                )
            const design = await service.save(userId, projectId, {
                name: file.name,
                isTemplate: file.isTemplate,
                document: JSON.stringify({
                    ...document,
                    layers: document.layers.map(layer =>
                        layer.kind === 'image'
                            ? { ...layer, assetId: added.get(layer.assetId)! }
                            : layer
                    ),
                }),
            })
            await refreshPreview(userId, projectId, design.id)
            return design
        },
        async list(userId: string, projectId: string) {
            await requireReader(userId, projectId)
            return store.list(projectId)
        },
        async get(userId: string, projectId: string, id: string) {
            await requireReader(userId, projectId)
            const found = await store.get(projectId, id)
            if (found === null) throw missing()
            return found
        },
        async save(
            userId: string,
            projectId: string,
            input: ImageDesignChanges,
            previous?: { readonly id: string; readonly revision: number }
        ) {
            return store.transaction(async () => {
                await requireManager(userId, projectId)
                const current =
                    previous === undefined ? null : await store.get(projectId, previous.id)
                if (previous !== undefined && current === null) throw missing()
                if (current !== null && current.design.revision !== previous?.revision)
                    throw new ImageDesignError(
                        409,
                        'image_design_changed',
                        'Someone else saved this design. Read it again.'
                    )
                if (current === null && (await store.count(projectId)) >= imageDesignLimit)
                    throw new ImageDesignError(
                        409,
                        'image_designs_full',
                        'The project already has the maximum number of designs.'
                    )
                const checked = checkImageDesignName(input.name ?? current?.design.name ?? '')
                if (!checked.ok) throw invalid('Give the design a name of at most 120 characters.')
                const document = checkedDocument(input.document ?? current?.documentJson ?? '')
                const assetIds = picturesOf(document)
                const usable = await store.usableAssets(projectId, assetIds)
                if (assetIds.some(id => !usable.has(id)))
                    throw new ImageDesignError(
                        400,
                        'image_design_media_missing',
                        'A picture of the design is not in the library of this project.'
                    )
                const at = now()
                const documentJson = JSON.stringify(document)
                const previousJson =
                    current === null || current.documentJson === documentJson
                        ? (current?.previousJson ?? null)
                        : current.documentJson
                // Undo needs its pictures until the next document change, even across renames.
                const previousIds =
                    previousJson === null ? [] : picturesOf(checkedDocument(previousJson))
                const id = current?.design.id ?? crypto.randomUUID()
                await store.save({
                    id,
                    projectId,
                    name: checked.name,
                    documentJson,
                    previousJson,
                    preview:
                        typeof input.preview === 'string'
                            ? checkedPreview(input.preview)
                            : // An older picture of a newer document would show the wrong thing.
                              input.preview === undefined && input.document === undefined
                              ? (current?.preview ?? null)
                              : null,
                    isTemplate: input.isTemplate ?? current?.design.isTemplate ?? false,
                    assetIds: [...new Set([...assetIds, ...previousIds])],
                    revision: (current?.design.revision ?? 0) + 1,
                    createdBy: current?.design.createdBy ?? userId,
                    updatedBy: userId,
                    createdAt: current?.design.createdAt ?? at,
                    updatedAt: at,
                })
                return (await store.get(projectId, id))!.design
            })
        },
        /** One that is already gone succeeds, so that a retry is not an error. */
        async remove(userId: string, projectId: string, id: string) {
            await store.transaction(async () => {
                await requireManager(userId, projectId)
                await store.remove(projectId, id)
            })
        },
    }
    return service
}

export type ImageDesignService = ReturnType<typeof createImageDesignService>
