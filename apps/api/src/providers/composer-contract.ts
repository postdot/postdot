import type { CustomHttpFetcher } from '@postdot/custom-http'

import type { PublisherRuntime } from '../modules/publishers/runtime'

/** One custom emoji a channel's server accepts in post text as `:shortcode:`. */
export interface ComposerEmojiItem {
    shortcode: string
    imageUrl: string
    staticImageUrl: string
    category: string | null
}

/** One account a mention can complete, in the handle format the server mentions with. */
export interface ComposerMentionSuggestion {
    id: string
    handle: string
    displayName: string
    avatarUrl: string | null
}

/** The channel connection a composer read runs through, neutral to any provider. */
export interface ComposerConnectionTarget {
    readonly projectId: string
    readonly credentialId: string
    readonly endpointUrl: string | null
}

/** What a composer read may use: the runtime holding credentials and the outbound fetcher. */
export interface ComposerReadContext {
    readonly publisher: PublisherRuntime
    readonly fetcher: CustomHttpFetcher
}

/**
 * The access token of the connection, when its credential still decrypts. Readers
 * call this only when their server gates the read, so a public endpoint never
 * touches the credential.
 */
export async function resolveComposerAccessToken(
    target: ComposerConnectionTarget,
    context: ComposerReadContext
): Promise<string | null> {
    const secrets = await context.publisher.credentialStore.resolvePublisherCredentialSecrets(
        target.projectId,
        target.credentialId
    )
    return secrets?.accessToken ?? null
}

export interface ComposerEmojiRead {
    /** The server origin to read and cache by, or null when the connection names none. */
    readonly origin: (endpointUrl: string | null) => string | null
    /** null when the server could not be read; the route answers 502 and caches nothing. */
    readonly list: (
        target: ComposerConnectionTarget,
        context: ComposerReadContext,
        origin: string
    ) => Promise<ComposerEmojiItem[] | null>
}

export type ComposerMentionSearchResult =
    | { readonly kind: 'success'; readonly suggestions: ComposerMentionSuggestion[] }
    | { readonly kind: 'not_connected' }
    | { readonly kind: 'unavailable' }

export interface ComposerMentionRead {
    readonly search: (
        target: ComposerConnectionTarget,
        context: ComposerReadContext,
        query: { readonly q: string; readonly limit: number | undefined }
    ) => Promise<ComposerMentionSearchResult>
}

/**
 * The composer reads a provider module offers for its channels. An absent key
 * answers not found, so a shared route never names a provider itself
 * ([ADR-091](../../../.autonomos/decisions/ADR-091-static-provider-integration-modules.md)).
 */
export interface ComposerReads {
    readonly emoji?: ComposerEmojiRead
    readonly mentions?: ComposerMentionRead
}
