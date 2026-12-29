import { gifProviders, type GifReference } from '@postdot/core'

import type { PickedMediaFile } from './api'
import { parsePlans, plansFor, type ChannelPlans } from './channel-plans'
import { noChannelMedia, type ChannelMedia } from './compose-channel-media'
import { parseVersions, versionsFor, type ChannelVersions } from './compose-versions'
import type { CivilDateTime } from './dates'
import type { LibraryAttachment } from './media-library'
import type { KeyValueStorage } from './storage'

/**
 * The composer's local autosave. The draft holds post text, the picked
 * channels, the schedule and references to the attached media files (local
 * picker URIs only, never bytes and never credentials), so killing the app
 * mid-post keeps the work. Storage is plain device storage: post text is
 * not a secret, and the storage key carries no credential material, only a
 * fingerprint when the account label alone cannot tell two sign-ins apart.
 */

export interface ComposeDraft {
    readonly title: string
    readonly showTitle: boolean
    readonly text: string
    readonly channelIds: readonly string[]
    /** What some channels publish instead of the text above. */
    readonly versions?: ChannelVersions
    readonly tagIds?: readonly string[]
    readonly mode: 'now' | 'later'
    readonly civil: CivilDateTime | null
    /** The channels with a time or a way of publishing of their own. */
    readonly plans?: ChannelPlans
    /** The channels Postdot can publish on by itself are published by a person this time. */
    readonly byHand?: boolean
    readonly media: readonly PickedMediaFile[]
    /** Project library assets attached from the library picker, by server id. */
    readonly libraryMedia?: readonly LibraryAttachment[]
    /** Unified display and publish order across local picks and library assets. */
    readonly mediaOrder?: readonly string[]
    readonly gif?: GifReference | null
}

export function draftChannels(
    selected: ReadonlySet<string>,
    pending: readonly string[] | null,
    versions: ChannelVersions,
    plans: ChannelPlans
) {
    // Until the catalog arrives, an empty selection does not mean the person removed every channel.
    const channelIds = pending ?? [...selected]
    return {
        channelIds,
        versions: versionsFor(versions, channelIds),
        plans: plansFor(plans, channelIds),
    }
}

export interface ComposeDraftScope {
    readonly serverUrl: string
    readonly accountLabel: string
    /** Fingerprint of the sign-in credential, used only inside the key. */
    readonly credentialFingerprint: string
    readonly projectId: string
}

/** FNV-1a hex digest, short and stable, for key material only. */
export function credentialFingerprint(secret: string): string {
    let hash = 0x811c9dc5
    for (let index = 0; index < secret.length; index++) {
        hash ^= secret.charCodeAt(index)
        hash = Math.imul(hash, 0x01000193) >>> 0
    }
    return hash.toString(16).padStart(8, '0')
}

/**
 * The storage key for one account in one project. An email label already
 * names the account, so it is used as it stands; the generic API-key label
 * names every key sign-in, so the credential fingerprint joins it there.
 */
export function composeDraftKey(scope: ComposeDraftScope): string {
    const account = scope.accountLabel.includes('@')
        ? scope.accountLabel
        : `${scope.accountLabel}:${scope.credentialFingerprint}`
    const parts = [scope.serverUrl, account, scope.projectId]
    return `postdot.compose.draft.v1:${parts.map(part => encodeURIComponent(part)).join(':')}`
}

/** A draft carries content only when there is text, a title or media. */
export function isEmptyComposeDraft(
    draft: Pick<ComposeDraft, 'title' | 'text' | 'media' | 'libraryMedia' | 'versions' | 'gif'>
): boolean {
    return (
        draft.text.trim().length === 0 &&
        draft.title.trim().length === 0 &&
        draft.media.length === 0 &&
        (draft.libraryMedia?.length ?? 0) === 0 &&
        draft.gif == null &&
        Object.keys(draft.versions ?? {}).length === 0
    )
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function stringList(value: unknown): string[] {
    return Array.isArray(value)
        ? value.filter((entry): entry is string => typeof entry === 'string')
        : []
}

function gifValue(value: unknown): GifReference | null {
    if (!isRecord(value) || !gifProviders.some(provider => provider === value.provider)) return null
    return [value.id, value.url, value.title, value.previewUrl].every(
        part => typeof part === 'string'
    )
        ? (value as unknown as GifReference)
        : null
}

function civilValue(value: unknown): CivilDateTime | null {
    if (!isRecord(value)) return null
    const { year, month, day, hour, minute } = value
    const parts = [year, month, day, hour, minute]
    if (!parts.every(part => typeof part === 'number' && Number.isInteger(part))) return null
    const civil = value as unknown as CivilDateTime
    if (civil.month < 1 || civil.month > 12) return null
    if (civil.day < 1 || civil.day > 31) return null
    if (civil.hour < 0 || civil.hour > 23) return null
    if (civil.minute < 0 || civil.minute > 59) return null
    if (civil.year < 1970 || civil.year > 2100) return null
    return {
        year: civil.year,
        month: civil.month,
        day: civil.day,
        hour: civil.hour,
        minute: civil.minute,
    }
}

function libraryReferences(value: unknown): LibraryAttachment[] {
    if (!Array.isArray(value)) return []
    const attachments: LibraryAttachment[] = []
    for (const entry of value) {
        if (!isRecord(entry)) continue
        const { assetId, fileName, accessibilityText } = entry
        if (typeof assetId !== 'string' || assetId.length === 0) continue
        attachments.push({
            assetId,
            fileName: typeof fileName === 'string' ? fileName : '',
            ...(typeof accessibilityText === 'string' && accessibilityText.length > 0
                ? { accessibilityText }
                : {}),
        })
    }
    return attachments
}

function mediaReferences(value: unknown): PickedMediaFile[] {
    if (!Array.isArray(value)) return []
    const files: PickedMediaFile[] = []
    for (const entry of value) {
        if (!isRecord(entry)) continue
        const { uri, fileName, mimeType, mediaType, size, accessibilityText } = entry
        if (typeof uri !== 'string' || uri.length === 0 || typeof fileName !== 'string') continue
        files.push({
            uri,
            fileName,
            mimeType: typeof mimeType === 'string' ? mimeType : null,
            ...(mediaType === 'image' || mediaType === 'video' ? { mediaType } : {}),
            ...(typeof size === 'number' && Number.isFinite(size) ? { size } : {}),
            ...(typeof accessibilityText === 'string' && accessibilityText.length > 0
                ? { accessibilityText }
                : {}),
        })
    }
    return files
}

/**
 * Parse a stored draft. Anything unexpected degrades field by field: a
 * corrupt value reads as no draft, and a draft with no content at all
 * (only channels or a schedule) reads as no draft too.
 */
export function parseComposeDraft(raw: string): ComposeDraft | null {
    let parsed: unknown
    try {
        parsed = JSON.parse(raw)
    } catch {
        return null
    }
    if (!isRecord(parsed)) return null
    const civil = civilValue(parsed.civil)
    const draft: ComposeDraft = {
        title: typeof parsed.title === 'string' ? parsed.title : '',
        showTitle: parsed.showTitle === true,
        text: typeof parsed.text === 'string' ? parsed.text : '',
        channelIds: stringList(parsed.channelIds),
        versions: parseVersions(parsed.versions),
        tagIds: stringList(parsed.tagIds),
        mode: parsed.mode === 'later' && civil !== null ? 'later' : 'now',
        civil,
        plans: parsePlans(parsed.plans, civilValue),
        byHand: parsed.byHand === true,
        gif: gifValue(parsed.gif),
        media: mediaReferences(parsed.media),
        libraryMedia: libraryReferences(parsed.libraryMedia),
        ...(Array.isArray(parsed.mediaOrder) ? { mediaOrder: stringList(parsed.mediaOrder) } : {}),
    }
    return isEmptyComposeDraft(draft) ? null : draft
}

function serializeComposeDraft(draft: ComposeDraft): string {
    return JSON.stringify({
        title: draft.title,
        showTitle: draft.showTitle,
        text: draft.text,
        channelIds: [...draft.channelIds],
        versions: draft.versions ?? {},
        tagIds: [...(draft.tagIds ?? [])],
        mode: draft.mode,
        civil: draft.civil,
        plans: draft.plans ?? {},
        byHand: draft.byHand === true,
        gif: draft.gif ?? null,
        libraryMedia: (draft.libraryMedia ?? []).map(attachment => ({
            assetId: attachment.assetId,
            fileName: attachment.fileName,
            ...(attachment.accessibilityText === undefined || attachment.accessibilityText === ''
                ? {}
                : { accessibilityText: attachment.accessibilityText }),
        })),
        media: draft.media.map(file => ({
            uri: file.uri,
            fileName: file.fileName,
            mimeType: file.mimeType ?? null,
            ...(file.mediaType === undefined ? {} : { mediaType: file.mediaType }),
            ...(file.size === undefined ? {} : { size: file.size }),
            ...(file.accessibilityText === undefined || file.accessibilityText === ''
                ? {}
                : { accessibilityText: file.accessibilityText }),
        })),
        ...(draft.mediaOrder === undefined || draft.mediaOrder.length === 0
            ? {}
            : { mediaOrder: [...draft.mediaOrder] }),
    })
}

export interface ComposeDraftTimers {
    setTimeout: (run: () => void, delayMs: number) => unknown
    clearTimeout: (handle: unknown) => void
}

export interface ComposeDraftStoreOptions {
    readonly debounceMs?: number
    readonly timers?: ComposeDraftTimers
}

const defaultTimers: ComposeDraftTimers = {
    setTimeout: (run, delayMs) => setTimeout(run, delayMs),
    clearTimeout: handle => clearTimeout(handle as ReturnType<typeof setTimeout>),
}

/**
 * Debounced draft writes over plain key-value storage. Saving an empty
 * draft removes the stored one, so deleting the text also deletes the
 * autosave. `flush` writes a pending draft immediately (the app is in the background),
 * and `clear` cancels a pending write for the same scope so a discarded
 * draft cannot resurrect itself when the timer fires.
 */
export function createComposeDraftStore(
    storage: KeyValueStorage,
    options: ComposeDraftStoreOptions = {}
) {
    const debounceMs = options.debounceMs ?? 400
    const timers = options.timers ?? defaultTimers
    let pendingTimer: unknown = null
    let pendingKey: string | null = null
    let pendingValue: string | null = null

    function cancelPending() {
        if (pendingTimer !== null) timers.clearTimeout(pendingTimer)
        pendingTimer = null
        pendingKey = null
        pendingValue = null
    }

    async function write(key: string, value: string | null) {
        if (value === null) await storage.removeItem(key)
        else await storage.setItem(key, value)
    }

    function valueFor(draft: ComposeDraft): string | null {
        return isEmptyComposeDraft(draft) ? null : serializeComposeDraft(draft)
    }

    return {
        async save(scope: ComposeDraftScope, draft: ComposeDraft): Promise<void> {
            cancelPending()
            await write(composeDraftKey(scope), valueFor(draft))
        },
        saveDebounced(scope: ComposeDraftScope, draft: ComposeDraft): void {
            cancelPending()
            pendingKey = composeDraftKey(scope)
            pendingValue = valueFor(draft)
            const key = pendingKey
            const value = pendingValue
            pendingTimer = timers.setTimeout(() => {
                pendingTimer = null
                pendingKey = null
                pendingValue = null
                void write(key, value).catch(() => undefined)
            }, debounceMs)
        },
        hasPending(): boolean {
            return pendingTimer !== null
        },
        async flush(): Promise<void> {
            if (pendingTimer === null || pendingKey === null) return
            const key = pendingKey
            const value = pendingValue
            cancelPending()
            await write(key, value)
        },
        async load(scope: ComposeDraftScope): Promise<ComposeDraft | null> {
            const raw = await storage.getItem(composeDraftKey(scope))
            return raw === null ? null : parseComposeDraft(raw)
        },
        async clear(scope: ComposeDraftScope): Promise<void> {
            const key = composeDraftKey(scope)
            if (pendingKey === key) cancelPending()
            await storage.removeItem(key)
        },
    }
}

export type ComposeDraftStore = ReturnType<typeof createComposeDraftStore>

/** One comparable view of the composer, for the unsaved-changes check. */
export interface ComposeSnapshot {
    readonly title: string
    readonly text: string
    readonly mediaUris: readonly string[]
    readonly libraryAssetIds: readonly string[]
    readonly mediaAltTexts: Readonly<Record<string, string>>
    readonly mediaOrder: readonly string[]
    readonly channelIds: readonly string[]
    readonly versions: ChannelVersions
    readonly tagIds: readonly string[]
    readonly mode: 'now' | 'later'
    readonly civil: CivilDateTime
    readonly plans: ChannelPlans
    readonly gifId: string | null
    readonly channelMedia: ChannelMedia
}

export function composeSnapshot(input: {
    readonly title: string
    readonly text: string
    readonly media: readonly PickedMediaFile[]
    readonly libraryMedia?: readonly LibraryAttachment[]
    readonly mediaOrder?: readonly string[]
    readonly channelIds: Iterable<string>
    readonly versions?: ChannelVersions
    readonly tagIds?: Iterable<string>
    readonly mode: 'now' | 'later'
    readonly civil: CivilDateTime
    readonly plans?: ChannelPlans
    readonly gif?: GifReference | null
    readonly channelMedia?: ChannelMedia
}): ComposeSnapshot {
    const mediaAltTexts: Record<string, string> = {}
    for (const file of input.media) {
        const alt = file.accessibilityText?.trim() ?? ''
        if (alt.length > 0) mediaAltTexts[`picked:${file.uri}`] = alt
    }
    for (const attachment of input.libraryMedia ?? []) {
        const alt = attachment.accessibilityText?.trim() ?? ''
        if (alt.length > 0) mediaAltTexts[`library:${attachment.assetId}`] = alt
    }
    return {
        title: input.title,
        text: input.text,
        mediaUris: input.media.map(file => file.uri),
        libraryAssetIds: (input.libraryMedia ?? []).map(attachment => attachment.assetId),
        mediaAltTexts,
        mediaOrder: [...(input.mediaOrder ?? [])],
        channelIds: [...input.channelIds],
        versions: input.versions ?? {},
        tagIds: [...(input.tagIds ?? [])],
        mode: input.mode,
        civil: input.civil,
        plans: input.plans ?? {},
        gifId: input.gif?.id ?? null,
        channelMedia: input.channelMedia ?? noChannelMedia,
    }
}

function sameStringSet(a: readonly string[], b: readonly string[]): boolean {
    const left = new Set(a)
    const right = new Set(b)
    if (left.size !== right.size) return false
    for (const entry of left) {
        if (!right.has(entry)) return false
    }
    return true
}

function sameByChannel(
    a: Readonly<Record<string, unknown>>,
    b: Readonly<Record<string, unknown>>
): boolean {
    const ids = new Set([...Object.keys(a), ...Object.keys(b)])
    return [...ids].every(id => JSON.stringify(a[id]) === JSON.stringify(b[id]))
}

function sameCivil(a: CivilDateTime, b: CivilDateTime): boolean {
    return (
        a.year === b.year &&
        a.month === b.month &&
        a.day === b.day &&
        a.hour === b.hour &&
        a.minute === b.minute
    )
}

/**
 * Whether the composer differs from the state it opened (or restored) on.
 * Text and title compare trimmed, so trailing whitespace alone never asks.
 */
export function hasUnsavedComposeChanges(
    current: ComposeSnapshot,
    initial: ComposeSnapshot
): boolean {
    if (current.text.trim() !== initial.text.trim()) return true
    if (current.title.trim() !== initial.title.trim()) return true
    if (current.mediaUris.length !== initial.mediaUris.length) return true
    if (current.mediaUris.some((uri, index) => uri !== initial.mediaUris[index])) return true
    if (current.libraryAssetIds.length !== initial.libraryAssetIds.length) return true
    if (current.libraryAssetIds.some((id, index) => id !== initial.libraryAssetIds[index]))
        return true
    if (current.mediaOrder.length !== initial.mediaOrder.length) return true
    if (current.mediaOrder.some((key, index) => key !== initial.mediaOrder[index])) return true
    if (JSON.stringify(current.mediaAltTexts) !== JSON.stringify(initial.mediaAltTexts)) return true
    if (!sameStringSet(current.channelIds, initial.channelIds)) return true
    if (!sameByChannel(current.versions, initial.versions)) return true
    if (!sameByChannel(current.channelMedia.own, initial.channelMedia.own)) return true
    if (!sameStringSet(current.channelMedia.hidden, initial.channelMedia.hidden)) return true
    if (!sameStringSet(current.tagIds, initial.tagIds)) return true
    if (current.mode !== initial.mode) return true
    // The picked time only counts while scheduling: with "now" selected the
    // seeded civil value drifts between openings and must not read as an edit.
    if (current.mode === 'later' && !sameCivil(current.civil, initial.civil)) return true
    if (!sameByChannel(current.plans, initial.plans)) return true
    if (current.gifId !== initial.gifId) return true
    return false
}

/** Typed input worth a discard confirmation: more than a few characters. */
export const DISCARDABLE_INPUT_MIN_LENGTH = 3

export function hasDiscardableInput(value: string): boolean {
    return value.trim().length > DISCARDABLE_INPUT_MIN_LENGTH
}
