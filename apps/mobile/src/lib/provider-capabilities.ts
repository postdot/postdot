/**
 * Platform remote capabilities mirrored from Studio's provider definitions
 * (`apps/web/src/providers/<id>/definition.ts`). Kept pure so action rules and
 * unit tests can evaluate what a published post supports without network calls.
 */

import { studioKey, type StudioMessageKey } from './studio-messages'
import type { EditorKind } from './text-format'

const TELEGRAM_REMOVAL_WINDOW_MS = 48 * 60 * 60 * 1000

export interface ProviderRemoteCapabilities {
    readonly id: string
    readonly name: string
    /** The network suggests accounts for an @mention, and draws its own emojis in a post. */
    readonly composerMentions?: boolean
    readonly composerEmoji?: boolean
    readonly supportsRemoteEdit?: boolean
    readonly supportsRemotePin?: boolean
    readonly supportsRemoteRemoval?: boolean
    readonly unpublishesOnRemoteRemoval?: boolean
    readonly threadReceiptNeedsCid?: boolean
    /** The network accepts one edit, for this long after publishing. */
    readonly editOnceWithinMs?: number
    readonly pollDisablesRemoteEdit?: boolean
    readonly requiresInstagramBasicScope?: boolean
    readonly removalWindowMs?: number
    readonly removalNoteKey?: StudioMessageKey
}

export const providerRemoteCapabilities: Readonly<Record<string, ProviderRemoteCapabilities>> = {
    bluesky: {
        id: 'bluesky',
        name: 'Bluesky',
        composerMentions: true,
        supportsRemoteRemoval: true,
        supportsRemotePin: true,
        supportsRemoteEdit: true,
        editOnceWithinMs: 5 * 60 * 1000,
        threadReceiptNeedsCid: true,
    },
    dailydev: {
        id: 'dailydev',
        name: 'daily.dev',
        supportsRemoteRemoval: true,
        supportsRemoteEdit: true,
    },
    devto: {
        id: 'devto',
        name: 'DEV.to',
        supportsRemoteRemoval: true,
        supportsRemoteEdit: true,
        unpublishesOnRemoteRemoval: true,
    },
    discord: {
        id: 'discord',
        name: 'Discord',
        supportsRemoteRemoval: true,
        supportsRemotePin: true,
        supportsRemoteEdit: true,
    },
    facebook: {
        id: 'facebook',
        name: 'Facebook',
        supportsRemoteRemoval: true,
        supportsRemoteEdit: true,
        removalNoteKey: studioKey('publication_facebook_removal_note'),
    },
    instagram: {
        id: 'instagram',
        name: 'Instagram',
        supportsRemoteRemoval: true,
        requiresInstagramBasicScope: true,
    },
    linkedin: {
        id: 'linkedin',
        name: 'LinkedIn',
        supportsRemoteRemoval: true,
        supportsRemoteEdit: true,
    },
    mastodon: {
        id: 'mastodon',
        name: 'Mastodon',
        composerMentions: true,
        composerEmoji: true,
        supportsRemoteRemoval: true,
        supportsRemotePin: true,
        supportsRemoteEdit: true,
        removalNoteKey: studioKey('publication_remote_removal_mastodon_note'),
    },
    misskey: {
        id: 'misskey',
        name: 'Misskey',
        composerEmoji: true,
    },
    pixelfed: {
        id: 'pixelfed',
        name: 'Pixelfed',
        composerMentions: true,
        composerEmoji: true,
    },
    telegram: {
        id: 'telegram',
        name: 'Telegram',
        supportsRemoteRemoval: true,
        supportsRemotePin: true,
        supportsRemoteEdit: true,
        pollDisablesRemoteEdit: true,
        removalWindowMs: TELEGRAM_REMOVAL_WINDOW_MS,
        removalNoteKey: studioKey('publication_telegram_removal_note'),
    },
    x: {
        id: 'x',
        name: 'X',
        supportsRemoteRemoval: true,
    },
}

/** How the text of a network is written, where it is more than plain text. */
export const providerEditors: Readonly<Record<string, EditorKind>> = {
    dailydev: 'article',
    devto: 'article',
    discord: 'discord',
    discourse: 'article',
    ghost: 'article',
    hashnode: 'article',
    lemmy: 'article',
    medium: 'article',
    micropub: 'article',
    pinterest: 'article',
    reddit: 'article',
    wordpress: 'article',
}

/** The formatting a channel understands, from the profile it follows. */
export function editorKind(profileContainer: unknown): EditorKind {
    const outer = asRecord(profileContainer)
    const execution = asRecord((asRecord(outer?.profile) ?? outer)?.execution)
    return execution?.kind === 'built_in' && typeof execution.contractId === 'string'
        ? (providerEditors[execution.contractId] ?? 'plain')
        : 'plain'
}

export interface ProfileExecutionTraits {
    readonly provider: ProviderRemoteCapabilities | null
    readonly isCustomRetraction: boolean
}

function asRecord(value: unknown): Readonly<Record<string, unknown>> | null {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
        ? (value as Readonly<Record<string, unknown>>)
        : null
}

/**
 * Reads the execution contract of a channel profile definition (the selected
 * target's profile when published, else the active profile) and resolves its
 * remote capabilities.
 */
export function profileRemoteTraits(
    profileContainer: unknown,
    fallbackProfileId?: string
): ProfileExecutionTraits {
    const outer = asRecord(profileContainer)
    const definition = outer !== null && asRecord(outer.profile) ? asRecord(outer.profile) : outer
    const execution = definition !== null ? asRecord(definition.execution) : null

    if (execution !== null && execution.kind === 'built_in') {
        const contractId = typeof execution.contractId === 'string' ? execution.contractId : ''
        return {
            provider: providerRemoteCapabilities[contractId] ?? null,
            isCustomRetraction: false,
        }
    }
    if (execution !== null && execution.kind === 'declarative_http') {
        return {
            provider: null,
            isCustomRetraction: execution.retraction !== undefined && execution.retraction !== null,
        }
    }
    if (fallbackProfileId !== undefined) {
        return {
            provider: providerRemoteCapabilities[fallbackProfileId] ?? null,
            isCustomRetraction: false,
        }
    }
    return { provider: null, isCustomRetraction: false }
}

/** Why a published post cannot be edited on this platform. */
export function remoteEditRefusal(
    traits: ProfileExecutionTraits,
    content: Readonly<Record<string, unknown>> | null | undefined,
    past: {
        readonly publishedAt: number | null
        readonly alreadyEdited: boolean
        readonly now: number
    }
): StudioMessageKey | null {
    const provider = traits.provider
    if (provider?.supportsRemoteEdit !== true) return studioKey('publication_edit_unsupported')
    if (provider.pollDisablesRemoteEdit === true && content?.poll != null)
        return studioKey('publication_edit_poll_unavailable')
    if (provider.editOnceWithinMs !== undefined) {
        const closesAt = (past.publishedAt ?? 0) + provider.editOnceWithinMs
        if (past.alreadyEdited || past.now >= closesAt)
            return studioKey('publication_edit_once_closed_hint')
    }
    return null
}

/** True when the platform lets this channel remove the published post right now. */
export function providerAllowsRemoteRemoval(
    traits: ProfileExecutionTraits,
    input: {
        readonly publishedAt: number | null
        readonly remoteRemovalState: string | null | undefined
        readonly remoteRemovalErrorCode: string | null | undefined
        readonly connectionScopes: readonly string[] | undefined
        readonly now?: number
    }
): boolean {
    if (input.remoteRemovalState === 'ambiguous') return false
    if (traits.isCustomRetraction) return true
    const provider = traits.provider
    if (provider === null || provider.supportsRemoteRemoval !== true) return false
    if (
        provider.requiresInstagramBasicScope === true &&
        !(input.connectionScopes ?? []).includes('instagram_basic')
    ) {
        return false
    }
    if (provider.removalWindowMs !== undefined) {
        const now = input.now ?? Date.now()
        if (
            input.remoteRemovalErrorCode === 'removal_window_expired' ||
            input.publishedAt === null ||
            now >= input.publishedAt + provider.removalWindowMs
        ) {
            return false
        }
    }
    return true
}
