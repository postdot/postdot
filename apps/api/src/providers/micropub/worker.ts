import type { ExternalEffectOutcome } from '@postdot/core'
import { createNetworkControlledFetcher } from '@postdot/custom-http'
import type { PublisherExecutionTarget } from '@postdot/db'
import {
    MICROPUB_MAX_RESPONSE_BYTES,
    MICROPUB_PROVIDER,
    createMicropubPublisher,
    normalizeMicropubAccessToken,
    normalizeMicropubEndpointUrl,
    readMicropubBodyContent,
    readMicropubTitleContent,
    type MicropubFetcher,
    type MicropubPublisher,
} from '@postdot/micropub'

import { ambiguousFailure, permanentFailure } from '../../modules/workflow/outcomes'
import { effectFetcher } from '../../modules/workflow/providers/effect-fetcher'
import type {
    BuiltInProviderAdapter,
    BuiltInProviderExecutionInput,
} from '../../modules/workflow/providers/registry'

export interface MicropubProviderAdapterOptions {
    readonly createPublisher?: () => MicropubPublisher
    readonly fetcher?: MicropubFetcher
}

export function createMicropubProviderAdapter(
    options: MicropubProviderAdapterOptions = {}
): BuiltInProviderAdapter {
    return {
        providerId: MICROPUB_PROVIDER,
        contractId: MICROPUB_PROVIDER,
        revision: 'post-v1',
        execute: input =>
            executeMicropubPublication({
                input,
                createPublisher:
                    options.createPublisher ??
                    (() =>
                        createMicropubPublisher({
                            fetcher: effectFetcher(
                                input.signal,
                                options.fetcher ??
                                    createNetworkControlledFetcher({
                                        maxResponseBytes: MICROPUB_MAX_RESPONSE_BYTES,
                                    }),
                                input.assertActive
                            ),
                        })),
            }),
    }
}

async function executeMicropubPublication(input: {
    readonly input: BuiltInProviderExecutionInput
    readonly createPublisher: () => MicropubPublisher
}): Promise<ExternalEffectOutcome> {
    const { input: execution, createPublisher } = input
    const target = execution.target
    const destination = toMicropubDestination(target.destination)
    if (destination === null || destination.id !== target.externalAccountId) {
        return permanentFailure('The Micropub publication destination is unavailable')
    }

    const endpointUrl = readMicropubEndpointUrl(target.endpointUrl)
    if (endpointUrl === null) {
        return permanentFailure('The Micropub endpoint URL is unavailable')
    }

    if (target.media.length > 0) {
        return permanentFailure('Micropub posts do not support media through Postdot yet')
    }

    const secrets = await execution.credentials.resolvePublisherCredentialSecrets(
        target.projectId,
        target.credentialId
    )
    if (secrets === null) {
        return permanentFailure('The Micropub publisher credential is unavailable')
    }
    let accessToken: string
    try {
        accessToken = normalizeMicropubAccessToken(secrets.accessToken)
    } catch {
        return permanentFailure('The Micropub publisher credential is unavailable')
    }

    const bodyText = readMicropubBodyContent(target.content)
    if (bodyText === null) {
        return permanentFailure('The execution revision does not contain Micropub post content')
    }
    const title = readMicropubTitleContent(target.content)

    let outcome: Awaited<ReturnType<MicropubPublisher['publishPost']>>
    try {
        outcome = await createPublisher().publishPost({
            endpointUrl,
            accessToken,
            ...(title === null ? {} : { title }),
            bodyText,
        })
    } catch {
        return ambiguousFailure('The Micropub post publication outcome is unknown')
    }

    if (outcome.type === 'permanent_failure' && outcome.code === 'authentication_required') {
        await execution.credentials.markPublisherCredentialReconnectRequired(
            target.projectId,
            target.credentialId
        )
    }
    return outcome
}

function readMicropubEndpointUrl(endpointUrl: string | null): string | null {
    if (endpointUrl === null) return null
    try {
        return normalizeMicropubEndpointUrl(endpointUrl)
    } catch {
        return null
    }
}

function toMicropubDestination(
    value: PublisherExecutionTarget['destination']
): { readonly type: 'account'; readonly id: string } | null {
    if (value === null || value.type !== 'account') return null
    const id = value.id.trim()
    return id.length > 0 && !/\s/.test(id) ? { type: 'account', id } : null
}
