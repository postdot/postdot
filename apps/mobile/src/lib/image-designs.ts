import type { PostdotClient } from '@postdot/client'
import type { ImageDesign } from '@postdot/core'

import { mediaContentSource, parseApiError, type MobileCredentials } from './api'

export type { ImageDesign } from '@postdot/core'

/**
 * The designs of the image editor. The shared client type leaves these routes
 * out, so they are typed here as the server declares them.
 */

interface Answer<T> {
    readonly data: T | null
    readonly error: unknown
    readonly status: number
}

function read<T>({ data, error, status }: Answer<T>): T {
    if (error !== null || data === null) throw parseApiError(status, error)
    return data
}

export interface DesignContent {
    readonly name: string
    /** The document, as JSON. */
    readonly document: string
    readonly preview: string | null
}

interface DesignRoutes {
    (args: { readonly designId: string }): {
        get(): Promise<Answer<{ readonly design: ImageDesign; readonly document: string }>>
        patch(
            body: Partial<DesignContent> & {
                readonly isTemplate?: boolean
                readonly revision: number
            }
        ): Promise<Answer<ImageDesign>>
        delete(): Promise<Answer<unknown>>
    }
    get(): Promise<Answer<{ readonly designs: readonly ImageDesign[] }>>
    post(body: DesignContent): Promise<Answer<ImageDesign>>
}

const routes = (client: PostdotClient, projectId: string) =>
    (client.api.projects({ projectId }) as unknown as { readonly 'image-designs': DesignRoutes })[
        'image-designs'
    ]

export async function listDesigns(client: PostdotClient, projectId: string) {
    return read(await routes(client, projectId).get()).designs
}

export async function openDesign(client: PostdotClient, projectId: string, designId: string) {
    return read(await routes(client, projectId)({ designId }).get())
}

/** Saves over the revision that was opened, or keeps a new design. */
export async function saveDesign(
    client: PostdotClient,
    projectId: string,
    content: DesignContent,
    current: ImageDesign | null
): Promise<ImageDesign> {
    const designs = routes(client, projectId)
    return read(
        current === null
            ? await designs.post(content)
            : await designs({ designId: current.id }).patch({
                  ...content,
                  revision: current.revision,
              })
    )
}

export async function setDesignTemplate(
    client: PostdotClient,
    projectId: string,
    { id, revision }: ImageDesign,
    isTemplate: boolean
) {
    read(await routes(client, projectId)({ designId: id }).patch({ isTemplate, revision }))
}

export async function deleteDesign(client: PostdotClient, projectId: string, designId: string) {
    read(await routes(client, projectId)({ designId }).delete())
}

/** Each saved revision has its own address, so that no older picture is shown for it. */
export function designPreviewSource(
    serverUrl: string,
    credentials: MobileCredentials,
    { projectId, id, revision }: ImageDesign
) {
    const { headers } = mediaContentSource(serverUrl, credentials, projectId, id)
    return {
        uri: `${serverUrl}/api/projects/${encodeURIComponent(projectId)}/image-designs/${encodeURIComponent(id)}/preview?revision=${revision}`,
        headers,
    }
}
