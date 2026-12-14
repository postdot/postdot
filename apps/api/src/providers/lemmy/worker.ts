import type { ExternalEffectOutcome } from '@postdot/core'
import { createNetworkControlledFetcher } from '@postdot/custom-http'
import type { PublisherExecutionTarget } from '@postdot/db'
import {
    LEMMY_MAX_RESPONSE_BYTES,
    LEMMY_PROVIDER,
    createLemmyPublisher,
    normalizeLemmyAccessToken,
    normalizeLemmyCommunityId,
    normalizeLemmySiteUrl,
    readLemmyBodyContent,
    readLemmyTitleContent,
    type LemmyFetcher,
    type LemmyPublisher,
} from '@postdot/lemmy'

import { ambiguousFailure, permanentFailure } from '../../modules/workflow/outcomes'
import { effectFetcher } from '../../modules/workflow/providers/effect-fetcher'
import type {
    BuiltInProviderAdapter,
    BuiltInProviderExecutionInput,
} from '../../modules/workflow/providers/registry'

export interface LemmyProviderAdapterOptions {
    readonly createPublisher?: () => LemmyPublisher
    readonly fetcher?: LemmyFetcher
}

export function createLemmyProviderAdapter(
    options: LemmyProviderAdapterOptions = {}
): BuiltInProviderAdapter {
    return {
        providerId: LEMMY_PROVIDER,
        contractId: LEMMY_PROVIDER,
        revision: 'post-v1',
        execute: input =>
            executeLemmyPublication({
                input,
                createPublisher:
                    options.createPublisher ??
                    (() =>
                        createLemmyPublisher({
                            fetcher: effectFetcher(
                                input.signal,
                                options.fetcher ??
                                    createNetworkControlledFetcher({
                                        maxResponseBytes: LEMMY_MAX_RESPONSE_BYTES,
                                    }),
                                input.assertActive
                            ),
                        })),
            }),
    }
}

async function executeLemmyPublication(input: {
    readonly input: BuiltInProviderExecutionInput
    readonly createPublisher: () => LemmyPublisher
}): Promise<ExternalEffectOutcome> {
    const { input: execution, createPublisher } = input
    const target = execution.target
    const destination = toLemmyDestination(target.destination)
    if (destination === null) {
        return permanentFailure('The Lemmy publication destination is unavailable')
    }

    const siteUrl = readLemmySiteUrl(target.endpointUrl)
    if (siteUrl === null) {
        return permanentFailure('The Lemmy installation URL is unavailable')
    }

    if (target.media.length > 0) {
        return permanentFailure('Lemmy posts do not support media through Postdot yet')
    }

    const secrets = await execution.credentials.resolvePublisherCredentialSecrets(
        target.projectId,
        target.credentialId
    )
    if (secrets === null) {
        return permanentFailure('The Lemmy publisher credential is unavailable')
    }
    const accessToken = readLemmyAccessToken(secrets.accessToken)
    if (accessToken === null) {
        return permanentFailure('The Lemmy publisher credential is unavailable')
    }

    const title = readLemmyTitleContent(target.content)
    if (title === null) {
        return permanentFailure('The execution revision does not contain a Lemmy post title')
    }
    const bodyText = readLemmyBodyContent(target.content)
    if (bodyText === null) {
        return permanentFailure('The execution revision does not contain Lemmy post content')
    }

    let outcome: Awaited<ReturnType<LemmyPublisher['publishPost']>>
    try {
        outcome = await createPublisher().publishPost({
            siteUrl,
            accessToken,
            communityId: destination.communityId,
            title,
            bodyText,
        })
    } catch {
        return ambiguousFailure('The Lemmy post publication outcome is unknown')
    }

    if (outcome.type === 'permanent_failure' && outcome.code === 'authentication_required') {
        await execution.credentials.markPublisherCredentialReconnectRequired(
            target.projectId,
            target.credentialId
        )
    }
    return outcome
}

function readLemmySiteUrl(endpointUrl: string | null): string | null {
    if (endpointUrl === null) return null
    try {
        return normalizeLemmySiteUrl(endpointUrl)
    } catch {
        return null
    }
}

function readLemmyAccessToken(value: string): string | null {
    try {
        return normalizeLemmyAccessToken(value)
    } catch {
        return null
    }
}

/**
 * The community ID lives on the connection destination: a `channel`
 * destination carries the numeric community ID. The shared per-account
 * credential never carries a community or an installation URL, so channels
 * using one account can target different communities.
 */
function toLemmyDestination(
    value: PublisherExecutionTarget['destination']
): { readonly communityId: number } | null {
    if (value === null) return null
    if (value.type !== 'channel') return null
    try {
        return { communityId: normalizeLemmyCommunityId(value.id) }
    } catch {
        return null
    }
}
