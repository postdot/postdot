import type { ExternalEffectOutcome } from '@postdot/core'
import { createNetworkControlledFetcher } from '@postdot/custom-http'
import type { PublisherExecutionTarget } from '@postdot/db'
import {
    MISSKEY_MAX_RESPONSE_BYTES,
    MISSKEY_PROVIDER,
    createMisskeyPublisher,
    normalizeMisskeyAccessToken,
    normalizeMisskeySiteUrl,
    readMisskeyNoteOptionalContent,
    readMisskeyTextContent,
    type MisskeyFetcher,
    type MisskeyPublisher,
} from '@postdot/misskey'

import { ambiguousFailure, permanentFailure } from '../../modules/workflow/outcomes'
import { effectFetcher } from '../../modules/workflow/providers/effect-fetcher'
import type {
    BuiltInProviderAdapter,
    BuiltInProviderExecutionInput,
} from '../../modules/workflow/providers/registry'

export interface MisskeyProviderAdapterOptions {
    readonly createPublisher?: () => MisskeyPublisher
    readonly fetcher?: MisskeyFetcher
}

export function createMisskeyProviderAdapter(
    options: MisskeyProviderAdapterOptions = {}
): BuiltInProviderAdapter {
    return {
        providerId: MISSKEY_PROVIDER,
        contractId: MISSKEY_PROVIDER,
        revision: 'note-v1',
        execute: input =>
            executeMisskeyPublication({
                input,
                createPublisher:
                    options.createPublisher ??
                    (() =>
                        createMisskeyPublisher({
                            fetcher: effectFetcher(
                                input.signal,
                                options.fetcher ??
                                    createNetworkControlledFetcher({
                                        maxResponseBytes: MISSKEY_MAX_RESPONSE_BYTES,
                                    }),
                                input.assertActive
                            ),
                        })),
            }),
    }
}

async function executeMisskeyPublication(input: {
    readonly input: BuiltInProviderExecutionInput
    readonly createPublisher: () => MisskeyPublisher
}): Promise<ExternalEffectOutcome> {
    const { input: execution, createPublisher } = input
    const target = execution.target
    const destination = toMisskeyDestination(target.destination)
    if (destination === null || destination.id !== target.externalAccountId) {
        return permanentFailure('The Misskey publication destination is unavailable')
    }

    const siteUrl = readMisskeySiteUrl(target.endpointUrl)
    if (siteUrl === null) {
        return permanentFailure('The Misskey server URL is unavailable')
    }

    if (target.media.length > 0) {
        return permanentFailure('Misskey notes do not support images through Postdot yet')
    }

    const secrets = await execution.credentials.resolvePublisherCredentialSecrets(
        target.projectId,
        target.credentialId
    )
    if (secrets === null) {
        return permanentFailure('The Misskey publisher credential is unavailable')
    }
    let accessToken: string
    try {
        accessToken = normalizeMisskeyAccessToken(secrets.accessToken)
    } catch {
        return permanentFailure('The Misskey publisher credential is unavailable')
    }

    const text = readMisskeyTextContent(target.content)
    if (text === null) {
        return permanentFailure('The execution revision does not contain Misskey note text')
    }

    const optional = readMisskeyNoteOptionalContent(target.content)
    if (!optional.ok) {
        return permanentFailure(optional.message)
    }

    let outcome: Awaited<ReturnType<MisskeyPublisher['publishNote']>>
    try {
        outcome = await createPublisher().publishNote({
            siteUrl,
            accessToken,
            text,
            ...optional.options,
        })
    } catch {
        return ambiguousFailure('The Misskey note publication outcome is unknown')
    }

    if (outcome.type === 'permanent_failure' && outcome.code === 'authentication_required') {
        await execution.credentials.markPublisherCredentialReconnectRequired(
            target.projectId,
            target.credentialId
        )
    }
    return outcome
}

function readMisskeySiteUrl(endpointUrl: string | null): string | null {
    if (endpointUrl === null) return null
    try {
        return normalizeMisskeySiteUrl(endpointUrl)
    } catch {
        return null
    }
}

function toMisskeyDestination(
    value: PublisherExecutionTarget['destination']
): { readonly type: 'account'; readonly id: string } | null {
    if (value === null || value.type !== 'account') return null
    const id = value.id.trim()
    return id.length > 0 && !/\s/.test(id) ? { type: 'account', id } : null
}
