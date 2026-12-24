import {
    checkImageDesignName,
    imageDesignDocumentMaxLength,
    imageDesignLimit,
    imageDesignPreviewMaxLength,
} from '@postdot/core'
import type { AccessStore, AssistantMemoryStore, ImageDesignStore } from '@postdot/db'
import { parseDocument, type ImageDocument } from '@postdot/image-model'

export class ImageDesignError extends Error {
    constructor(
        readonly status: 400 | 403 | 404 | 409,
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
    now = Date.now,
}: {
    store: ImageDesignStore
    access: Pick<
        AccessStore,
        'canAccessProject' | 'isInstanceAdmin' | 'getProjectWorkspaceId' | 'canManageWorkspace'
    >
    context: Pick<AssistantMemoryStore, 'projectName'>
    active: (projectId: string) => Promise<boolean>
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

    return {
        canManage,
        canRead,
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
                const id = current?.design.id ?? crypto.randomUUID()
                await store.save({
                    id,
                    projectId,
                    name: checked.name,
                    documentJson: JSON.stringify(document),
                    preview:
                        typeof input.preview === 'string'
                            ? checkedPreview(input.preview)
                            : // An older picture of a newer document would show the wrong thing.
                              input.preview === undefined && input.document === undefined
                              ? (current?.preview ?? null)
                              : null,
                    isTemplate: input.isTemplate ?? current?.design.isTemplate ?? false,
                    assetIds,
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
}

export type ImageDesignService = ReturnType<typeof createImageDesignService>
