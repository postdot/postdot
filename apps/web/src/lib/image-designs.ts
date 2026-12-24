import { useQuery } from '@tanstack/react-query'

import { client, errorFrom, unwrap } from '@/lib/api-transport'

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

/** The design as a drawing, or whole with its pictures, to be opened by another installation. */
export async function downloadImageDesign(
    { projectId, id, name }: ImageDesign,
    kind: 'svg' | 'postdot'
): Promise<File> {
    const path = `/api/projects/${encodeURIComponent(projectId)}/image-designs/${encodeURIComponent(id)}`
    const response = await fetch(kind === 'svg' ? `${path}/picture?format=svg` : `${path}/file`)
    if (!response.ok) throw errorFrom(response.status, await response.json().catch(() => null))
    return new File([await response.blob()], `${name}.${kind}`)
}

/** Adds the design of a file to the project, and its pictures to the library. */
export async function openImageDesignFile(projectId: string, file: File): Promise<ImageDesign> {
    const response = await fetch(
        `/api/projects/${encodeURIComponent(projectId)}/image-designs/file`,
        { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: file }
    )
    if (!response.ok) throw errorFrom(response.status, await response.json().catch(() => null))
    return (await response.json()) as ImageDesign
}

/** Hands a file to the browser to be saved. */
export function saveToDevice(file: File) {
    const link = document.createElement('a')
    link.href = URL.createObjectURL(file)
    link.download = file.name
    link.click()
    setTimeout(() => URL.revokeObjectURL(link.href), 10_000)
}
