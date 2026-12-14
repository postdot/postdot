import type { ExternalEffectOutcome } from '@postdot/core'
import { createNetworkControlledFetcher } from '@postdot/custom-http'
import type { PublisherExecutionTarget } from '@postdot/db'
import {
    MEDIUM_MAX_RESPONSE_BYTES,
    MEDIUM_PROVIDER,
    createMediumPublisher,
    normalizeMediumAccessToken,
    normalizeMediumId,
    readMediumBodyContent,
    readMediumPostOptionalContent,
    readMediumTitleContent,
    type MediumFetcher,
    type MediumPublisher,
} from '@postdot/medium'

import { ambiguousFailure, permanentFailure } from '../../modules/workflow/outcomes'
import { effectFetcher } from '../../modules/workflow/providers/effect-fetcher'
import type {
    BuiltInProviderAdapter,
    BuiltInProviderExecutionInput,
} from '../../modules/workflow/providers/registry'

export interface MediumProviderAdapterOptions {
    readonly createPublisher?: () => MediumPublisher
    readonly fetcher?: MediumFetcher
}

export function createMediumProviderAdapter(
    options: MediumProviderAdapterOptions = {}
): BuiltInProviderAdapter {
    return {
        providerId: MEDIUM_PROVIDER,
        contractId: MEDIUM_PROVIDER,
        revision: 'post-v1',
        execute: input =>
            executeMediumPublication({
                input,
                createPublisher:
                    options.createPublisher ??
                    (() =>
                        createMediumPublisher({
                            fetcher: effectFetcher(
                                input.signal,
                                options.fetcher ??
                                    createNetworkControlledFetcher({
                                        maxResponseBytes: MEDIUM_MAX_RESPONSE_BYTES,
                                    }),
                                input.assertActive
                            ),
                        })),
            }),
    }
}

async function executeMediumPublication(input: {
    readonly input: BuiltInProviderExecutionInput
    readonly createPublisher: () => MediumPublisher
}): Promise<ExternalEffectOutcome> {
    const { input: execution, createPublisher } = input
    const target = execution.target
    const destination = toMediumDestination(target.destination)
    if (destination === null) {
        return permanentFailure('The Medium publication destination is unavailable')
    }
    if (destination.type === 'account' && destination.id !== target.externalAccountId) {
        return permanentFailure('The Medium publication destination is unavailable')
    }

    const secrets = await execution.credentials.resolvePublisherCredentialSecrets(
        target.projectId,
        target.credentialId
    )
    if (secrets === null) {
        return permanentFailure('The Medium publisher credential is unavailable')
    }
    let accessToken: string
    try {
        accessToken = normalizeMediumAccessToken(secrets.accessToken)
    } catch {
        return permanentFailure('The Medium publisher credential is unavailable')
    }

    if (target.media.length > 0) {
        return permanentFailure('Medium posts do not support attached media through Postdot yet')
    }

    const title = readMediumTitleContent(target.content)
    if (title === null) {
        return permanentFailure('The execution revision does not contain a Medium post title')
    }
    const body = readMediumBodyContent(target.content)
    if (body === null) {
        return permanentFailure('The execution revision does not contain Medium post content')
    }

    const optional = readMediumPostOptionalContent(target.content)
    if (!optional.ok) {
        return permanentFailure(optional.message)
    }

    let outcome: Awaited<ReturnType<MediumPublisher['publishPost']>>
    try {
        outcome = await createPublisher().publishPost({
            accessToken,
            authorId: target.externalAccountId,
            ...(destination.type === 'organization' ? { publicationId: destination.id } : {}),
            title,
            content: body,
            ...optional.options,
        })
    } catch {
        return ambiguousFailure('The Medium post publication outcome is unknown')
    }

    if (outcome.type === 'permanent_failure' && outcome.code === 'authentication_required') {
        await execution.credentials.markPublisherCredentialReconnectRequired(
            target.projectId,
            target.credentialId
        )
    }
    return outcome
}

function toMediumDestination(
    value: PublisherExecutionTarget['destination']
): { readonly type: 'account' | 'organization'; readonly id: string } | null {
    if (value === null || (value.type !== 'account' && value.type !== 'organization')) {
        return null
    }
    try {
        return { type: value.type, id: normalizeMediumId(value.id) }
    } catch {
        return null
    }
}
