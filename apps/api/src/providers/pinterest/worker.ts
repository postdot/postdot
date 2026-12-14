import type { ExternalEffectOutcome } from '@postdot/core'
import { createNetworkControlledFetcher } from '@postdot/custom-http'
import type { PublisherExecutionTarget } from '@postdot/db'
import {
    PINTEREST_MAX_ALT_TEXT_LENGTH,
    PINTEREST_MAX_IMAGES,
    PINTEREST_PROVIDER,
    createPinterestPublisher,
    isPinterestBoardId,
    normalizePinterestAccessToken,
    readPinterestDescriptionContent,
    readPinterestPostOptionalContent,
    readPinterestTitleContent,
    type PinterestFetcher,
    type PinterestMediaSource,
    type PinterestPublisher,
} from '@postdot/pinterest'

import {
    ambiguousFailure,
    permanentFailure,
    retryableFailure,
} from '../../modules/workflow/outcomes'
import { effectFetcher } from '../../modules/workflow/providers/effect-fetcher'
import type {
    BuiltInProviderAdapter,
    BuiltInProviderExecutionInput,
} from '../../modules/workflow/providers/registry'

export interface PinterestProviderAdapterOptions {
    readonly createPublisher?: () => PinterestPublisher
    readonly fetcher?: PinterestFetcher
}

export function createPinterestProviderAdapter(
    options: PinterestProviderAdapterOptions = {}
): BuiltInProviderAdapter {
    return {
        providerId: PINTEREST_PROVIDER,
        contractId: PINTEREST_PROVIDER,
        revision: 'post-v1',
        execute: input =>
            executePinterestPublication({
                input,
                createPublisher:
                    options.createPublisher ??
                    (() =>
                        createPinterestPublisher({
                            fetcher: effectFetcher(
                                input.signal,
                                options.fetcher ?? createNetworkControlledFetcher(),
                                input.assertActive
                            ),
                        })),
            }),
    }
}

async function executePinterestPublication(input: {
    readonly input: BuiltInProviderExecutionInput
    readonly createPublisher: () => PinterestPublisher
}): Promise<ExternalEffectOutcome> {
    const { input: execution, createPublisher } = input
    const target = execution.target
    const boardId = toPinterestBoardId(target.destination)
    if (boardId === null) {
        return permanentFailure('The Pinterest publication destination is unavailable')
    }

    const secrets = await execution.credentials.resolvePublisherCredentialSecrets(
        target.projectId,
        target.credentialId
    )
    if (secrets === null) {
        return permanentFailure('The Pinterest publisher credential is unavailable')
    }
    let accessToken: string
    try {
        accessToken = normalizePinterestAccessToken(secrets.accessToken)
    } catch {
        return permanentFailure('The Pinterest publisher credential is unavailable')
    }

    const title = readPinterestTitleContent(target.content)
    if (title === null) {
        return permanentFailure('The execution revision does not contain a Pinterest pin title')
    }
    const description = readPinterestDescriptionContent(target.content)
    const optional = readPinterestPostOptionalContent(target.content)
    if (!optional.ok) {
        return permanentFailure(optional.message)
    }

    const media = await resolvePinterestMedia(execution)
    if (media.kind === 'failed') return media.outcome

    const altText = optional.options.altText ?? firstAccessibilityText(execution) ?? undefined

    let outcome: Awaited<ReturnType<PinterestPublisher['publishPin']>>
    try {
        outcome = await createPublisher().publishPin({
            accessToken,
            boardId,
            title,
            ...(description === null ? {} : { description }),
            ...optional.options,
            ...(altText === undefined ? {} : { altText }),
            media: media.source,
        })
    } catch {
        return ambiguousFailure('The Pinterest pin publication outcome is unknown')
    }

    if (outcome.type === 'permanent_failure' && outcome.code === 'unauthorized') {
        await execution.credentials.markPublisherCredentialReconnectRequired(
            target.projectId,
            target.credentialId
        )
    }
    return outcome
}

function firstAccessibilityText(input: BuiltInProviderExecutionInput): string | null {
    const media = input.target.media[0]
    if (media === undefined) return null
    const text = media.accessibilityText?.trim()
    if (text === undefined || text.length === 0) return null
    return text.length > PINTEREST_MAX_ALT_TEXT_LENGTH
        ? text.slice(0, PINTEREST_MAX_ALT_TEXT_LENGTH)
        : text
}

async function resolvePinterestMedia(
    input: BuiltInProviderExecutionInput
): Promise<
    | { readonly kind: 'ready'; readonly source: PinterestMediaSource }
    | { readonly kind: 'failed'; readonly outcome: ExternalEffectOutcome }
> {
    if (input.target.media.length === 0) {
        return {
            kind: 'failed',
            outcome: permanentFailure('A Pinterest pin requires at least one image'),
        }
    }
    if (input.target.media.length > PINTEREST_MAX_IMAGES) {
        return {
            kind: 'failed',
            outcome: permanentFailure(
                `Pinterest pins support at most ${PINTEREST_MAX_IMAGES} images`
            ),
        }
    }
    for (const media of input.target.media) {
        if (
            media.family !== 'image' ||
            (media.contentType !== 'image/jpeg' &&
                media.contentType !== 'image/png' &&
                media.contentType !== 'image/webp' &&
                media.contentType !== 'image/gif')
        ) {
            return {
                kind: 'failed',
                outcome: permanentFailure(
                    'Pinterest pins support JPEG, PNG, WebP and GIF images only'
                ),
            }
        }
    }
    if (input.resolveMediaUrl === undefined) {
        return {
            kind: 'failed',
            outcome: permanentFailure(
                'Pinterest image publishing requires signed public media delivery'
            ),
        }
    }

    const urls: string[] = []
    for (const media of input.target.media) {
        let url: string | null
        try {
            url = await input.resolveMediaUrl(media, { projectId: input.target.projectId })
        } catch {
            return {
                kind: 'failed',
                outcome: retryableFailure(
                    'The Pinterest media URL could not be prepared; retry is safe'
                ),
            }
        }
        if (url === null || !isHttpUrl(url)) {
            return {
                kind: 'failed',
                outcome: permanentFailure('The Pinterest image URL is unavailable'),
            }
        }
        urls.push(url)
    }

    const first = urls[0]
    if (first === undefined) {
        return {
            kind: 'failed',
            outcome: permanentFailure('A Pinterest pin requires at least one image'),
        }
    }
    return {
        kind: 'ready',
        source:
            urls.length === 1
                ? { kind: 'image_url', url: first }
                : { kind: 'multiple_image_urls', urls },
    }
}

/**
 * The board ID lives on the connection destination: a `channel` destination
 * carries the Pinterest board ID. The shared per-account credential never
 * carries a board, so channels using one Pinterest account can pin to
 * different boards.
 */
function toPinterestBoardId(value: PublisherExecutionTarget['destination']): string | null {
    if (value === null || value.type !== 'channel') return null
    const id = value.id.trim()
    return isPinterestBoardId(id) ? id : null
}

function isHttpUrl(value: string): boolean {
    try {
        const url = new URL(value)
        return (
            (url.protocol === 'https:' || url.protocol === 'http:') &&
            url.username.length === 0 &&
            url.password.length === 0
        )
    } catch {
        return false
    }
}
