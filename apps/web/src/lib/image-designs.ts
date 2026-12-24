import { useQuery } from '@tanstack/react-query'

import { client, unwrap } from '@/lib/api-transport'

export const imageDesignsKey = (projectId: string) => ['image-designs', projectId] as const

const routes = (projectId: string) => client.api.projects({ projectId })['image-designs']

export async function listImageDesigns(projectId: string) {
    return unwrap(await routes(projectId).get()).designs
}

export type ImageDesign = Awaited<ReturnType<typeof listImageDesigns>>[number]

export interface ImageDesignContent {
    readonly name: string
    /** The document, as JSON. */
    readonly document: string
    readonly preview: string | null
}

export function useImageDesigns(projectId: string, enabled = true) {
    return useQuery({
        queryKey: imageDesignsKey(projectId),
        queryFn: () => listImageDesigns(projectId),
        enabled,
        staleTime: 15_000,
    })
}

export async function openImageDesign(projectId: string, designId: string) {
    return unwrap(await routes(projectId)({ designId }).get())
}

/** Saves over the revision that was opened, or keeps a new design. */
export async function saveImageDesign(
    projectId: string,
    content: ImageDesignContent,
    current: ImageDesign | null
): Promise<ImageDesign> {
    return current === null
        ? unwrap(await routes(projectId).post(content))
        : unwrap(
              await routes(projectId)({ designId: current.id }).patch({
                  ...content,
                  revision: current.revision,
              })
          )
}

export async function setImageTemplate(
    projectId: string,
    { id, revision }: ImageDesign,
    isTemplate: boolean
): Promise<ImageDesign> {
    return unwrap(await routes(projectId)({ designId: id }).patch({ isTemplate, revision }))
}

export async function undoImageDesign(projectId: string, { id, revision }: ImageDesign) {
    return unwrap(await routes(projectId)({ designId: id }).undo.post({ revision }))
}

export async function deleteImageDesign(projectId: string, designId: string): Promise<void> {
    unwrap(await routes(projectId)({ designId }).delete())
}

/** Each saved revision has its own address, so that a browser never shows an older picture. */
export const imageDesignPreviewUrl = ({ projectId, id, revision }: ImageDesign) =>
    `/api/projects/${encodeURIComponent(projectId)}/image-designs/${encodeURIComponent(id)}/preview?revision=${revision}`
