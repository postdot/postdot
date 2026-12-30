import type { ExternalEffectOutcome } from '@postdot/core'
import { createNetworkControlledFetcher } from '@postdot/custom-http'
import {
    DAILYDEV_EXECUTION_CONTRACT_REVISION,
    DAILYDEV_MAX_IMAGES,
    DAILYDEV_PROVIDER,
    createDailydevPublisher,
    isDailydevId,
    readDailydevPostContent,
    type DailydevDestination,
    type DailydevFetcher,
    type DailydevPublisher,
} from '@postdot/dailydev'
import type { PublisherExecutionTarget } from '@postdot/db'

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

export type DailydevExecutionRevision = typeof DAILYDEV_EXECUTION_CONTRACT_REVISION

export interface DailydevProviderAdapterOptions {
    readonly revision?: DailydevExecutionRevision
    readonly createPublisher?: () => DailydevPublisher
    readonly fetcher?: DailydevFetcher
}

const allowedImageMimeTypes = new Set(['image/jpeg', 'image/png', 'image/webp'])

export function createDailydevProviderAdapter(
    options: DailydevProviderAdapterOptions = {}
): BuiltInProviderAdapter {
    return {
        providerId: DAILYDEV_PROVIDER,
        contractId: DAILYDEV_PROVIDER,
        revision: options.revision ?? DAILYDEV_EXECUTION_CONTRACT_REVISION,
        execute: input =>
            executeDailydevPublication({
                input,
                createPublisher:
                    options.createPublisher ??
                    (() =>
                        createDailydevPublisher({
                            fetcher: effectFetcher(
                                input.signal,
                                options.fetcher ?? createNetworkControlledFetcher(),
                                input.assertActive
                            ),
                        })),
            }),
    }
}

async function executeDailydevPublication(input: {
    readonly input: BuiltInProviderExecutionInput
    readonly createPublisher: () => DailydevPublisher
}): Promise<ExternalEffectOutcome> {
    const { input: execution, createPublisher } = input
    const target = execution.target
    const destination = toDailydevDestination(target.destination)
    if (destination === null) {
        return permanentFailure('The daily.dev publication destination is unavailable')
    }
    if (destination.type === 'account' && destination.id !== target.externalAccountId) {
        return permanentFailure('The daily.dev publication destination is unavailable')
    }

    const secrets = await execution.credentials.resolvePublisherCredentialSecrets(
        target.projectId,
        target.credentialId
    )
    if (secrets === null || secrets.accessToken.trim().length === 0) {
        return permanentFailure('The daily.dev publisher token is unavailable')
    }

    const parsed = readDailydevPostContent(target.content)
    if (!parsed.ok) {
        return permanentFailure(parsed.message)
    }

    let outcome: Awaited<ReturnType<DailydevPublisher['publishPost']>>
    if (parsed.post.kind === 'link') {
        if (target.media.length > 0) {
            return permanentFailure('daily.dev shared link posts cannot include cover media')
        }
        try {
            outcome = await createPublisher().publishPost({
                apiKey: secrets.accessToken,
                destination,
                url: parsed.post.url,
                ...(parsed.post.commentary === undefined
                    ? {}
                    : { commentary: parsed.post.commentary }),
            })
        } catch {
            return ambiguousFailure('The daily.dev post publication outcome is unknown')
        }
    } else {
        const imageUrl = await resolveCoverImageUrl(execution)
        if (imageUrl.kind === 'failed') return imageUrl.outcome
        try {
            outcome = await createPublisher().publishPost({
                apiKey: secrets.accessToken,
                destination,
                title: parsed.post.title,
                ...(parsed.post.content === undefined ? {} : { content: parsed.post.content }),
                ...(imageUrl.url === undefined ? {} : { imageUrl: imageUrl.url }),
            })
        } catch {
            return ambiguousFailure('The daily.dev post publication outcome is unknown')
        }
    }

    if (outcome.type === 'permanent_failure' && outcome.code === 'authentication_required') {
        await execution.credentials.markPublisherCredentialReconnectRequired(
            target.projectId,
            target.credentialId
        )
    }
    return outcome
}

async function resolveCoverImageUrl(
    input: BuiltInProviderExecutionInput
): Promise<
    | { readonly kind: 'ready'; readonly url?: string }
    | { readonly kind: 'failed'; readonly outcome: ExternalEffectOutcome }
> {
    if (input.target.media.length === 0) return { kind: 'ready' }
    if (input.target.media.length > DAILYDEV_MAX_IMAGES) {
        return {
            kind: 'failed',
            outcome: permanentFailure(
                `daily.dev written posts support at most ${DAILYDEV_MAX_IMAGES} cover image`
            ),
        }
    }
    const media = input.target.media[0]
    if (media === undefined) return { kind: 'ready' }
    if (media.family !== 'image' || !allowedImageMimeTypes.has(media.contentType)) {
        return {
            kind: 'failed',
            outcome: permanentFailure(
                'daily.dev cover images must be JPEG, PNG, or WebP (not SVG)'
            ),
        }
    }
    if (input.resolveMediaUrl === undefined) {
        return {
            kind: 'failed',
            outcome: permanentFailure(
                'daily.dev cover image publishing requires signed public media delivery'
            ),
        }
    }

    let url: string | null
    try {
        url = await input.resolveMediaUrl(media, { projectId: input.target.projectId })
    } catch {
        return {
            kind: 'failed',
            outcome: retryableFailure(
                'The daily.dev cover image URL could not be prepared; retry is safe'
            ),
        }
    }
    if (url === null || !isHttpUrl(url)) {
        return {
            kind: 'failed',
            outcome: permanentFailure('The daily.dev cover image URL is unavailable'),
        }
    }
    return { kind: 'ready', url }
}

function toDailydevDestination(
    value: PublisherExecutionTarget['destination']
): DailydevDestination | null {
    if (value === null || (value.type !== 'account' && value.type !== 'channel')) return null
    const id = value.id.trim()
    if (!isDailydevId(id)) return null
    return { type: value.type, id, name: value.name }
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
