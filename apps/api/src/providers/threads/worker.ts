import type { ExternalEffectOutcome } from '@postdot/core'
import { createNetworkControlledFetcher } from '@postdot/custom-http'
import type { PublisherCredentialRefreshContext, PublisherExecutionMedia } from '@postdot/db'
import {
    THREADS_EXECUTION_CONTRACT_REVISION,
    THREADS_MAX_ALT_TEXT_LENGTH,
    THREADS_MAX_IMAGE_BYTES,
    THREADS_MAX_RESPONSE_BYTES,
    THREADS_MAX_VIDEO_BYTES,
    THREADS_PROVIDER,
    ThreadsOAuthError,
    createThreadsPublisher,
    isThreadsMediaUrl,
    isThreadsUserId,
    normalizeThreadsAccessToken,
    readThreadsMediaAssetIds,
    readThreadsTextContent,
    refreshThreadsAccessToken,
    type ThreadsFetcher,
    type ThreadsMediaInput,
    type ThreadsPublisher,
} from '@postdot/threads'

import {
    ambiguousFailure,
    permanentFailure,
    retryableFailure,
} from '../../modules/workflow/outcomes'
import { effectFetcher } from '../../modules/workflow/providers/effect-fetcher'
import { verifyPinnedMediaContent } from '../../modules/workflow/providers/media-integrity'
import type {
    BuiltInProviderAdapter,
    BuiltInProviderExecutionInput,
} from '../../modules/workflow/providers/registry'

/** Threads refreshes a long-lived token only once it is at least a day old. */
const minimumRefreshAgeMs = 24 * 60 * 60 * 1000

export interface ThreadsProviderAdapterOptions {
    readonly createPublisher?: () => ThreadsPublisher
    readonly fetcher?: ThreadsFetcher
}

export function createThreadsProviderAdapter(
    options: ThreadsProviderAdapterOptions = {}
): BuiltInProviderAdapter {
    return {
        providerId: THREADS_PROVIDER,
        contractId: THREADS_PROVIDER,
        revision: THREADS_EXECUTION_CONTRACT_REVISION,
        execute: input =>
            executeThreadsPublication({
                input,
                createPublisher:
                    options.createPublisher ??
                    (() =>
                        createThreadsPublisher({
                            signal: input.signal,
                            fetcher: effectFetcher(
                                input.signal,
                                options.fetcher ??
                                    createNetworkControlledFetcher({
                                        maxResponseBytes: THREADS_MAX_RESPONSE_BYTES,
                                    }),
                                input.assertActive
                            ),
                        })),
                refreshFetcher: () =>
                    effectFetcher(
                        input.signal,
                        options.fetcher ??
                            createNetworkControlledFetcher({
                                maxResponseBytes: THREADS_MAX_RESPONSE_BYTES,
                            }),
                        input.assertActive
                    ),
            }),
    }
}

interface ThreadsProviderSession {
    readonly issuedAt: number
    readonly userId: string
}

function parseThreadsProviderSession(value: string | null): ThreadsProviderSession | null {
    if (value === null) return null
    let parsed: unknown
    try {
        parsed = JSON.parse(value)
    } catch {
        return null
    }
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null
    const session = parsed as Record<string, unknown>
    if (session.version !== 1) return null
    const issuedAt = session.issuedAt
    if (typeof issuedAt !== 'number' || !Number.isSafeInteger(issuedAt) || issuedAt < 0) return null
    if (!isThreadsUserId(session.userId)) return null
    return { issuedAt, userId: session.userId }
}

async function executeThreadsPublication(input: {
    readonly input: BuiltInProviderExecutionInput
    readonly createPublisher: () => ThreadsPublisher
    readonly refreshFetcher: () => ThreadsFetcher
}): Promise<ExternalEffectOutcome> {
    const { input: execution, createPublisher, refreshFetcher } = input
    const target = execution.target

    if (
        target.profile.execution.kind !== 'built_in' ||
        target.profile.execution.contractId !== THREADS_PROVIDER ||
        target.profile.execution.revision !== THREADS_EXECUTION_CONTRACT_REVISION
    ) {
        return permanentFailure('The Threads execution contract is unavailable')
    }

    const destination = toThreadsDestination(target.destination)
    if (destination === null || destination.id !== target.externalAccountId) {
        return permanentFailure('The Threads publication destination is unavailable')
    }

    const text = readThreadsTextContent(target.content)
    const assetIds = readThreadsMediaAssetIds(target.content)
    if (assetIds === null || assetIds.length !== target.media.length) {
        return permanentFailure('The Threads execution media is invalid')
    }
    if (text === null && target.media.length === 0) {
        return permanentFailure('The Threads execution content is invalid')
    }
    for (const [index, pinned] of target.media.entries()) {
        if (readPinnedThreadsMedia(pinned, assetIds[index]!) === null) {
            return permanentFailure('The pinned Threads media is invalid or unavailable')
        }
    }

    if (target.credentialState !== 'active') {
        return permanentFailure('The Threads credential is unavailable')
    }

    let token:
        | {
              readonly ok: true
              readonly accessToken: string
              readonly markReconnectRequired: () => Promise<void>
          }
        | { readonly ok: false; readonly outcome: ExternalEffectOutcome }
    try {
        token = await execution.credentials.withPublisherCredentialRefresh(
            target.projectId,
            target.credentialId,
            async context => {
                if (!context) {
                    return {
                        ok: false,
                        outcome: permanentFailure('The Threads credential is unavailable'),
                    } as const
                }
                const resolved = await resolveThreadsAccessToken({
                    execution,
                    context,
                    refreshFetcher,
                })
                return resolved.ok
                    ? { ...resolved, markReconnectRequired: context.markReconnectRequired }
                    : resolved
            },
            execution.signal
        )
    } catch {
        return retryableFailure('The Threads credential could not be read; retry is safe')
    }
    if (!token.ok) return token.outcome

    const media: ThreadsMediaInput[] = []
    for (const pinned of target.media) {
        const resolved = await resolveThreadsMediaUrl(execution, pinned)
        if ('outcome' in resolved) return resolved.outcome
        media.push(resolved.value)
    }

    let outcome: Awaited<ReturnType<ThreadsPublisher['publishPost']>>
    try {
        outcome = await createPublisher().publishPost({
            userId: destination.id,
            accessToken: token.accessToken,
            ...(text === null ? {} : { text }),
            ...(media.length === 0 ? {} : { media }),
        })
    } catch {
        return ambiguousFailure('The Threads post publication outcome is unknown')
    }

    if (outcome.type === 'permanent_failure' && outcome.code === 'unauthorized') {
        await token.markReconnectRequired()
    }
    return outcome
}

/**
 * Renews a long-lived Threads token once it is old enough. The refresh
 * endpoint needs no client secret, so a directly connected token renews
 * like an OAuth-issued one. A token with a known past deadline is never
 * used; a transient refresh failure falls back to a still-valid token when
 * the deadline is unknown or in the future.
 */
async function resolveThreadsAccessToken(input: {
    readonly execution: BuiltInProviderExecutionInput
    readonly context: PublisherCredentialRefreshContext
    readonly refreshFetcher: () => ThreadsFetcher
}): Promise<
    | { readonly ok: true; readonly accessToken: string }
    | { readonly ok: false; readonly outcome: ExternalEffectOutcome }
> {
    const { context } = input
    const expiresAt = context.credential.expiresAt
    if (expiresAt !== null && expiresAt <= context.now()) {
        await context.markReconnectRequired()
        return {
            ok: false,
            outcome: permanentFailure('The Threads connection expired; reconnect the account'),
        }
    }
    let accessToken: string
    try {
        accessToken = normalizeThreadsAccessToken(context.secrets.accessToken)
    } catch {
        return {
            ok: false,
            outcome: permanentFailure('The Threads access token is unavailable'),
        }
    }
    const session = parseThreadsProviderSession(context.secrets.providerSession)
    if (session === null) return { ok: true, accessToken }
    if (context.now() - session.issuedAt < minimumRefreshAgeMs) {
        return { ok: true, accessToken }
    }

    let refreshed: Awaited<ReturnType<typeof refreshThreadsAccessToken>>
    try {
        refreshed = await refreshThreadsAccessToken(
            { accessToken },
            { fetcher: input.refreshFetcher(), now: context.now }
        )
    } catch (error) {
        const code = error instanceof ThreadsOAuthError ? error.code : null
        if (code === 'unauthorized' || code === 'token_invalid') {
            if (!input.execution.signal?.aborted) await context.markReconnectRequired()
            return {
                ok: false,
                outcome: permanentFailure(
                    'The Threads connection is no longer valid; reconnect the account'
                ),
            }
        }
        // The stored token may still be valid; publish with it and let the
        // provider answer. A known near deadline retries instead.
        if (expiresAt !== null && expiresAt - context.now() <= minimumRefreshAgeMs) {
            return {
                ok: false,
                outcome: retryableFailure(
                    'The Threads credential could not be refreshed; retry is safe'
                ),
            }
        }
        return { ok: true, accessToken }
    }

    const replaced = await context.replaceTokens({
        accessToken: refreshed.accessToken,
        refreshToken: null,
        providerSession: JSON.stringify({
            version: 1,
            issuedAt: context.now(),
            userId: session.userId,
        }),
        expiresAt: refreshed.expiresAt,
    })
    if (replaced.kind !== 'updated') {
        return {
            ok: false,
            outcome: retryableFailure(
                'The refreshed Threads credential could not be persisted; retry is safe'
            ),
        }
    }
    return { ok: true, accessToken: refreshed.accessToken }
}

async function resolveThreadsMediaUrl(
    execution: BuiltInProviderExecutionInput,
    pinned: PublisherExecutionMedia
): Promise<{ readonly value: ThreadsMediaInput } | { readonly outcome: ExternalEffectOutcome }> {
    const target = execution.target
    if (!execution.media) {
        return { outcome: permanentFailure('The Threads media service is unavailable') }
    }
    let verified: boolean
    try {
        verified = await verifyPinnedMediaContent(execution.media, target.projectId, pinned)
    } catch {
        return {
            outcome: retryableFailure('The pinned Threads media could not be read; retry is safe'),
        }
    }
    if (!verified) {
        return {
            outcome: permanentFailure('The pinned Threads media changed or is unavailable'),
        }
    }
    if (!execution.resolveMediaUrl) {
        return {
            outcome: permanentFailure(
                'Threads media publishing requires signed public media delivery'
            ),
        }
    }
    let url: string | null
    try {
        url = await execution.resolveMediaUrl(pinned, { projectId: target.projectId })
    } catch {
        return {
            outcome: retryableFailure('The Threads media URL could not be prepared; retry is safe'),
        }
    }
    if (url === null) {
        return { outcome: permanentFailure('The Threads media URL is unavailable') }
    }
    if (!isThreadsMediaUrl(url)) {
        return {
            outcome: permanentFailure('The Threads media URL is not a public HTTPS address'),
        }
    }
    const kind = pinned.family === 'video' ? 'video' : 'image'
    return {
        value: {
            kind,
            url,
            ...(pinned.accessibilityText === null ? {} : { altText: pinned.accessibilityText }),
        },
    }
}

function readPinnedThreadsMedia(
    pinned: PublisherExecutionMedia,
    referenceAssetId: string
): ThreadsMediaInput | null {
    if (pinned.assetId !== referenceAssetId) return null
    if (pinned.byteSize <= 0) return null
    if (pinned.family === 'image') {
        if (pinned.contentType !== 'image/jpeg' && pinned.contentType !== 'image/png') return null
        if (pinned.byteSize > THREADS_MAX_IMAGE_BYTES) return null
    } else if (pinned.family === 'video') {
        if (pinned.contentType !== 'video/mp4' && pinned.contentType !== 'video/quicktime')
            return null
        if (pinned.byteSize > THREADS_MAX_VIDEO_BYTES) return null
    } else {
        return null
    }
    const accessibilityText = pinned.accessibilityText
    if (
        accessibilityText !== null &&
        Array.from(accessibilityText).length > THREADS_MAX_ALT_TEXT_LENGTH
    ) {
        return null
    }
    return {
        kind: pinned.family === 'video' ? 'video' : 'image',
        url: '',
        ...(accessibilityText === null ? {} : { altText: accessibilityText }),
    }
}

function toThreadsDestination(
    value: BuiltInProviderExecutionInput['target']['destination']
): { readonly type: 'account'; readonly id: string } | null {
    if (value === null || value.type !== 'account') return null
    const id = value.id.trim()
    if (!isThreadsUserId(id)) return null
    return { type: 'account', id }
}
