import type { PostdotClient } from '@postdot/client'

import { MobileApiError, type MediaReference } from './api'
import type { MessageKey } from './i18n'
import { read, routesOf, type Call } from './routes'

/**
 * Pure shaping for the media library: one grid cell per asset, page
 * merging, and the library attachments Compose holds beside device picks.
 * The server owns library order and asset state; this module only picks
 * the representation a cell describes and keeps selections duplicate-free.
 */

export type LibraryMediaFamily = 'image' | 'video' | 'audio' | 'document' | null

export interface LibraryMediaItem {
    readonly assetId: string
    readonly fileName: string
    readonly family: LibraryMediaFamily
    readonly state: MediaReference['asset']['state']
    readonly width: number | null
    readonly height: number | null
    readonly byteSize: number | null
    readonly accessibilityText: string | null
}

/** One library asset attached to a draft post, by its server id. */
export interface LibraryAttachment {
    readonly assetId: string
    readonly fileName: string
    readonly accessibilityText?: string
}

/**
 * The cell view of one library reference. The original representation
 * carries the family and dimensions the grid shows; a reference with no
 * representations yet still lists by filename.
 */
export function libraryMediaItem(reference: MediaReference): LibraryMediaItem {
    const original =
        reference.representations.find(representation => representation.kind === 'original') ??
        reference.representations[0] ??
        null
    return {
        assetId: reference.asset.id,
        fileName: reference.asset.originalFilename,
        family: original?.family ?? null,
        state: reference.asset.state,
        width: original?.width ?? null,
        height: original?.height ?? null,
        byteSize: original?.byteSize ?? null,
        accessibilityText: reference.asset.defaultAccessibilityText,
    }
}

export function isLibraryImage(item: LibraryMediaItem): boolean {
    return item.family === 'image'
}

/** Only a ready asset can be attached to a post. */
export function canAttachLibraryItem(item: LibraryMediaItem): boolean {
    return item.state === 'ready'
}

/**
 * Append one library page, dropping assets already on screen. Cursor pages
 * can overlap after a new upload, and a grid must never show a twin.
 */
export function appendLibraryPage(
    current: readonly LibraryMediaItem[],
    next: readonly MediaReference[]
): readonly LibraryMediaItem[] {
    const seen = new Set(current.map(item => item.assetId))
    const merged = [...current]
    for (const reference of next) {
        if (seen.has(reference.asset.id)) continue
        seen.add(reference.asset.id)
        merged.push(libraryMediaItem(reference))
    }
    return merged
}

/**
 * Attach library items to a draft, in pick order, dropping any asset the
 * draft already holds. Mirrors the device-picker append rule.
 */
export function appendLibraryAttachments(
    current: readonly LibraryAttachment[],
    items: readonly (Pick<LibraryMediaItem, 'assetId' | 'fileName'> & {
        readonly accessibilityText?: string | null
    })[]
): readonly LibraryAttachment[] {
    const seen = new Set(current.map(attachment => attachment.assetId))
    const next = [...current]
    for (const item of items) {
        if (seen.has(item.assetId)) continue
        seen.add(item.assetId)
        const alt = item.accessibilityText?.trim()
        next.push({
            assetId: item.assetId,
            fileName: item.fileName,
            ...(alt ? { accessibilityText: alt } : {}),
        })
    }
    return next
}

export function removeLibraryAttachment(
    current: readonly LibraryAttachment[],
    assetId: string
): readonly LibraryAttachment[] {
    return current.filter(attachment => attachment.assetId !== assetId)
}

/** The asset ids a draft sends with its post, in attach order. */
export function libraryAttachmentIds(attachments: readonly LibraryAttachment[]): readonly string[] {
    return attachments.map(attachment => attachment.assetId)
}

/** Why the server will never take this file, or null when another try may work. */
export function uploadRefusal(error: unknown): MessageKey | null {
    if (!(error instanceof MobileApiError)) return null
    if (error.code === 'metadata_unstrippable') return 'media_metadata_unstrippable'
    if (error.code === 'file_too_large') return 'media_file_too_large'
    if (error.code === 'file_type_not_allowed') return 'media_file_type_not_allowed'
    return null
}

/** "2.4 MB", in the digits of the language. */
export function formatFileSize(bytes: number, locale: string): string {
    const units = ['kB', 'MB', 'GB'] as const
    let value = bytes / 1_000
    let unit = 0
    while (value >= 1_000 && unit < units.length - 1) {
        value /= 1_000
        unit += 1
    }
    const digits = value >= 100 || unit === 0 ? 0 : 1
    return `${new Intl.NumberFormat(locale, { maximumFractionDigits: digits }).format(value)} ${units[unit]}`
}

interface ImportRoutes {
    projects(args: { readonly projectId: string }): {
        readonly media: {
            readonly sources: {
                readonly get: Call<{ readonly sources: readonly { readonly id: string }[] }>
            }
            readonly imports: {
                readonly url: {
                    readonly post: Call<
                        | { readonly status: 'ready' | 'failed' }
                        | {
                              readonly status: 'pending'
                              readonly media: { readonly intent: { readonly id: string } }
                          },
                        { readonly url: string }
                    >
                }
            }
        }
    }
}

const importRoutes = (client: PostdotClient, projectId: string) =>
    routesOf<ImportRoutes>(client).projects({ projectId }).media

/** Whether the installation fetches files from an address itself. */
export async function canImportFromUrl(client: PostdotClient, projectId: string): Promise<boolean> {
    return read(await importRoutes(client, projectId).sources.get()).sources.some(
        ({ id }) => id === 'url'
    )
}

/** The server reads the address, so the file never travels through the phone. */
export async function importFromUrl(
    client: PostdotClient,
    projectId: string,
    url: string
): Promise<void> {
    const imported = read(await importRoutes(client, projectId).imports.url.post({ url }))
    if (imported.status === 'failed') throw new MobileApiError(422, 'validation_error', '')
    if (imported.status !== 'pending') return
    const intentId = imported.media.intent.id
    read(await client.api.projects({ projectId }).media.uploads({ intentId }).finalize.post())
}
