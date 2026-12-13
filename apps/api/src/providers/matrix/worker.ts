import type { ExternalEffectOutcome } from '@postdot/core'
import { createNetworkControlledFetcher } from '@postdot/custom-http'
import type { PublisherExecutionTarget } from '@postdot/db'
import {
    MATRIX_PROVIDER,
    createMatrixPublisher,
    isMatrixRoomId,
    normalizeMatrixAccessToken,
    normalizeMatrixHomeserverUrl,
    readMatrixTextContent,
    type MatrixFetcher,
    type MatrixPublisher,
} from '@postdot/matrix'

import { ambiguousFailure, permanentFailure } from '../../modules/workflow/outcomes'
import { effectFetcher } from '../../modules/workflow/providers/effect-fetcher'
import type {
    BuiltInProviderAdapter,
    BuiltInProviderExecutionInput,
} from '../../modules/workflow/providers/registry'

export interface MatrixProviderAdapterOptions {
    readonly createPublisher?: () => MatrixPublisher
    readonly fetcher?: MatrixFetcher
}

export function createMatrixProviderAdapter(
    options: MatrixProviderAdapterOptions = {}
): BuiltInProviderAdapter {
    return {
        providerId: MATRIX_PROVIDER,
        contractId: MATRIX_PROVIDER,
        revision: 'message-v1',
        execute: input =>
            executeMatrixPublication({
                input,
                createPublisher:
                    options.createPublisher ??
                    (() =>
                        createMatrixPublisher({
                            fetcher: effectFetcher(
                                input.signal,
                                options.fetcher ?? createNetworkControlledFetcher(),
                                input.assertActive
                            ),
                        })),
            }),
    }
}

async function executeMatrixPublication(input: {
    readonly input: BuiltInProviderExecutionInput
    readonly createPublisher: () => MatrixPublisher
}): Promise<ExternalEffectOutcome> {
    const { input: execution, createPublisher } = input
    const target = execution.target
    const destination = toMatrixDestination(target.destination)
    if (destination === null) {
        return permanentFailure('The Matrix publication destination is unavailable')
    }

    const homeserverUrl = readMatrixHomeserverUrl(target.endpointUrl)
    if (homeserverUrl === null) {
        return permanentFailure('The Matrix homeserver URL is unavailable')
    }

    if (target.media.length > 0) {
        return permanentFailure('Matrix messages do not support media through Postdot yet')
    }

    const secrets = await execution.credentials.resolvePublisherCredentialSecrets(
        target.projectId,
        target.credentialId
    )
    if (secrets === null) {
        return permanentFailure('The Matrix publisher credential is unavailable')
    }
    let accessToken: string
    try {
        accessToken = normalizeMatrixAccessToken(secrets.accessToken)
    } catch {
        return permanentFailure('The Matrix publisher credential is unavailable')
    }

    const text = readMatrixTextContent(target.content)
    if (text === null) {
        return permanentFailure('The execution revision does not contain Matrix message text')
    }

    let outcome: Awaited<ReturnType<MatrixPublisher['publishMessage']>>
    try {
        outcome = await createPublisher().publishMessage({
            homeserverUrl,
            roomId: destination.id,
            accessToken,
            text,
            transactionId: `postdot-${target.publicationId}-${target.attempt}`,
        })
    } catch {
        return ambiguousFailure('The Matrix message publication outcome is unknown')
    }

    if (outcome.type === 'permanent_failure' && outcome.code === 'authentication_required') {
        await execution.credentials.markPublisherCredentialReconnectRequired(
            target.projectId,
            target.credentialId
        )
    }
    return outcome
}

function readMatrixHomeserverUrl(endpointUrl: string | null): string | null {
    if (endpointUrl === null) return null
    try {
        return normalizeMatrixHomeserverUrl(endpointUrl)
    } catch {
        return null
    }
}

function toMatrixDestination(
    value: PublisherExecutionTarget['destination']
): { readonly type: 'channel'; readonly id: string } | null {
    if (value === null || value.type !== 'channel') return null
    const id = value.id.trim()
    return isMatrixRoomId(id) ? { type: 'channel', id } : null
}
