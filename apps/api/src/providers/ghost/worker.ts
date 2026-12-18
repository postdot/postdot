import type { ExternalEffectOutcome } from '@postdot/core'
import { createNetworkControlledFetcher } from '@postdot/custom-http'
import type { PublisherExecutionTarget } from '@postdot/db'
import {
    GHOST_MAX_IMAGES,
    GHOST_PROVIDER,
    createGhostPublisher,
    normalizeGhostSiteUrl,
    readGhostBodyContent,
    readGhostPostOptionalContent,
    readGhostTitleContent,
    type GhostFetcher,
    type GhostPublisher,
} from '@postdot/ghost'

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

export interface GhostProviderAdapterOptions {
    readonly createPublisher?: () => GhostPublisher
    readonly fetcher?: GhostFetcher
}

export function createGhostProviderAdapter(
    options: GhostProviderAdapterOptions = {}
): BuiltInProviderAdapter {
    return {
        providerId: GHOST_PROVIDER,
        contractId: GHOST_PROVIDER,
        revision: 'post-v1',
        execute: input =>
            executeGhostPublication({
                input,
                createPublisher:
                    options.createPublisher ??
                    (() =>
                        createGhostPublisher({
                            fetcher: effectFetcher(
                                input.signal,
                                options.fetcher ?? createNetworkControlledFetcher(),
                                input.assertActive
                            ),
                        })),
            }),
    }
}

async function executeGhostPublication(input: {
    readonly input: BuiltInProviderExecutionInput
    readonly createPublisher: () => GhostPublisher
}): Promise<ExternalEffectOutcome> {
    const { input: execution, createPublisher } = input
    const target = execution.target
    const destination = toGhostDestination(target.destination)
    if (destination === null || destination.id !== target.externalAccountId) {
        return permanentFailure('The Ghost publication destination is unavailable')
    }

    const siteUrl = readGhostSiteUrl(target.endpointUrl)
    if (siteUrl === null) {
        return permanentFailure('The Ghost site URL is unavailable')
    }

    const secrets = await execution.credentials.resolvePublisherCredentialSecrets(
        target.projectId,
        target.credentialId
    )
    if (secrets === null) {
        return permanentFailure('The Ghost publisher credential is unavailable')
    }
    if (secrets.accessToken.trim().length === 0) {
        return permanentFailure('The Ghost publisher Admin API key is unavailable')
    }

    const title = readGhostTitleContent(target.content)
    if (title === null) {
        return permanentFailure('The execution revision does not contain a Ghost post title')
    }
    const bodyText = readGhostBodyContent(target.content)
    if (bodyText === null) {
        return permanentFailure('The execution revision does not contain Ghost post content')
    }

    const optional = readGhostPostOptionalContent(target.content)
    if (!optional.ok) {
        return permanentFailure(optional.message)
    }

    const featureImageUrl = await resolveFeatureImageUrl(execution)
    if (featureImageUrl.kind === 'failed') return featureImageUrl.outcome

    let outcome: Awaited<ReturnType<GhostPublisher['publishPost']>>
    try {
        outcome = await createPublisher().publishPost({
            siteUrl,
            adminApiKey: secrets.accessToken,
            title,
            bodyText,
            ...optional.options,
            ...(featureImageUrl.url === undefined ? {} : { featureImageUrl: featureImageUrl.url }),
        })
    } catch {
        return ambiguousFailure('The Ghost post publication outcome is unknown')
    }

    if (outcome.type === 'permanent_failure' && outcome.code === 'authentication_required') {
        await execution.credentials.markPublisherCredentialReconnectRequired(
            target.projectId,
            target.credentialId
        )
    }
    return outcome
}

function readGhostSiteUrl(endpointUrl: string | null): string | null {
    if (endpointUrl === null) return null
    try {
        return normalizeGhostSiteUrl(endpointUrl)
    } catch {
        return null
    }
}

async function resolveFeatureImageUrl(
    input: BuiltInProviderExecutionInput
): Promise<
    | { readonly kind: 'ready'; readonly url?: string }
    | { readonly kind: 'failed'; readonly outcome: ExternalEffectOutcome }
> {
    if (input.target.media.length === 0) return { kind: 'ready' }
    if (input.target.media.length > GHOST_MAX_IMAGES) {
        return {
            kind: 'failed',
            outcome: permanentFailure(`Ghost posts support at most ${GHOST_MAX_IMAGES} image`),
        }
    }
    const media = input.target.media[0]
    if (media === undefined) return { kind: 'ready' }
    if (
        media.family !== 'image' ||
        (media.contentType !== 'image/jpeg' &&
            media.contentType !== 'image/png' &&
            media.contentType !== 'image/webp' &&
            media.contentType !== 'image/gif')
    ) {
        return {
            kind: 'failed',
            outcome: permanentFailure('Ghost posts support JPEG, PNG, WebP and GIF images only'),
        }
    }
    if (input.resolveMediaUrl === undefined) {
        return {
            kind: 'failed',
            outcome: permanentFailure(
                'Ghost image publishing requires signed public media delivery'
            ),
        }
    }

    let url: string | null
    try {
        url = await input.resolveMediaUrl(media, { projectId: input.target.projectId })
    } catch {
        return {
            kind: 'failed',
            outcome: retryableFailure('The Ghost media URL could not be prepared; retry is safe'),
        }
    }
    if (url === null || !isHttpUrl(url)) {
        return {
            kind: 'failed',
            outcome: permanentFailure('The Ghost feature image URL is unavailable'),
        }
    }
    return { kind: 'ready', url }
}

function toGhostDestination(
    value: PublisherExecutionTarget['destination']
): { readonly type: 'account'; readonly id: string } | null {
    if (value === null || value.type !== 'account') return null
    const id = value.id.trim()
    return id.length > 0 && !/\s/.test(id) ? { type: 'account', id } : null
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
