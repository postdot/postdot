import type { ProjectInboxComment } from './api'

/**
 * Pure shaping for the inbox screen: comment identity, the author label,
 * reply eligibility and page merging. The server owns inbox ordering,
 * counts and reply support (`canReply` already folds provider support in);
 * this module only keeps the client-side rules Studio applies, unit tested
 * without a device or a server.
 */

export type InboxStatusFilter = 'all' | 'unreplied'

/**
 * A comment URI is unique on its platform, not across channels: two channels
 * can carry the same id, so every per-comment interaction keys on both.
 * Mirrors Studio's `inboxCommentKey`.
 */
export function inboxCommentKey(
    comment: Pick<ProjectInboxComment, 'publicationId' | 'id'>
): string {
    return `${comment.publicationId}:${comment.id}`
}

/** The author as readers know them: the display name, else the handle. */
export function inboxAuthorLabel(
    comment: Pick<ProjectInboxComment, 'authorName' | 'authorHandle'>
): string | null {
    return comment.authorName ?? comment.authorHandle
}

/**
 * Whether this comment can be answered from the inbox. The server folds
 * provider reply support into `canReply`; the send endpoint still enforces
 * project permission, and its refusal surfaces in the composer.
 */
export function canReplyToComment(comment: Pick<ProjectInboxComment, 'canReply'>): boolean {
    return comment.canReply
}

/**
 * Append one inbox page to what is on screen, dropping any comment already
 * shown. Pages can overlap when a new comment arrives between reads, and
 * the same composite key must never appear twice in the list.
 */
export function appendInboxPage(
    current: readonly ProjectInboxComment[],
    next: readonly ProjectInboxComment[]
): readonly ProjectInboxComment[] {
    const seen = new Set(current.map(inboxCommentKey))
    const merged = [...current]
    for (const comment of next) {
        const key = inboxCommentKey(comment)
        if (seen.has(key)) continue
        seen.add(key)
        merged.push(comment)
    }
    return merged
}

/**
 * A UUID for one reply attempt, built from caller-supplied random bytes so
 * the shape is testable. Hermes has no guaranteed `crypto.randomUUID`, so
 * the screen fills bytes from `crypto.getRandomValues` when present and
 * falls back to `Math.random`; either way the value only has to be unique
 * per attempt, never secret.
 */
export function replyRequestId(randomByte: () => number): string {
    const bytes: number[] = []
    for (let index = 0; index < 16; index += 1) {
        bytes.push(Math.floor(randomByte()) & 0xff)
    }
    bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40
    bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80
    const hex = bytes.map(byte => byte.toString(16).padStart(2, '0')).join('')
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

/** Random bytes for `replyRequestId`, from the platform when it offers them. */
export function replyRandomByte(): number {
    const cryptoObject = (globalThis as { crypto?: Crypto }).crypto
    if (cryptoObject !== undefined && typeof cryptoObject.getRandomValues === 'function') {
        return cryptoObject.getRandomValues(new Uint8Array(1))[0] ?? 0
    }
    return Math.floor(Math.random() * 256)
}
