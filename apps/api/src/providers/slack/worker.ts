import type { ExternalEffectOutcome } from '@postdot/core'
import { createNetworkControlledFetcher } from '@postdot/custom-http'
import type { PublisherExecutionTarget } from '@postdot/db'
import {
    SLACK_PROVIDER,
    createSlackPublisher,
    isSlackChannelId,
    normalizeSlackBotToken,
    normalizeSlackTeamUrl,
    readSlackMessageOptionalContent,
    readSlackTextContent,
    type SlackFetcher,
    type SlackPublisher,
} from '@postdot/slack'

import { ambiguousFailure, permanentFailure } from '../../modules/workflow/outcomes'
import { effectFetcher } from '../../modules/workflow/providers/effect-fetcher'
import type {
    BuiltInProviderAdapter,
    BuiltInProviderExecutionInput,
} from '../../modules/workflow/providers/registry'

export interface SlackProviderAdapterOptions {
    readonly createPublisher?: () => SlackPublisher
    readonly fetcher?: SlackFetcher
}

export function createSlackProviderAdapter(
    options: SlackProviderAdapterOptions = {}
): BuiltInProviderAdapter {
    return {
        providerId: SLACK_PROVIDER,
        contractId: SLACK_PROVIDER,
        revision: 'message-v1',
        execute: input =>
            executeSlackPublication({
                input,
                createPublisher:
                    options.createPublisher ??
                    (() =>
                        createSlackPublisher({
                            fetcher: effectFetcher(
                                input.signal,
                                options.fetcher ?? createNetworkControlledFetcher(),
                                input.assertActive
                            ),
                        })),
            }),
    }
}

async function executeSlackPublication(input: {
    readonly input: BuiltInProviderExecutionInput
    readonly createPublisher: () => SlackPublisher
}): Promise<ExternalEffectOutcome> {
    const { input: execution, createPublisher } = input
    const target = execution.target
    const destination = toSlackDestination(target.destination)
    if (destination === null) {
        return permanentFailure('The Slack publication destination is unavailable')
    }

    const teamUrl = readSlackTeamUrl(target.endpointUrl)
    if (target.endpointUrl !== null && teamUrl === null) {
        return permanentFailure('The Slack team URL is unavailable')
    }

    if (target.media.length > 0) {
        return permanentFailure('Slack messages do not support media through Postdot yet')
    }

    const secrets = await execution.credentials.resolvePublisherCredentialSecrets(
        target.projectId,
        target.credentialId
    )
    if (secrets === null) {
        return permanentFailure('The Slack publisher credential is unavailable')
    }
    let botToken: string
    try {
        botToken = normalizeSlackBotToken(secrets.accessToken)
    } catch {
        return permanentFailure('The Slack publisher credential is unavailable')
    }

    const text = readSlackTextContent(target.content)
    if (text === null) {
        return permanentFailure('The execution revision does not contain Slack message text')
    }

    const optional = readSlackMessageOptionalContent(target.content)
    if (!optional.ok) {
        return permanentFailure(optional.message)
    }

    let outcome: Awaited<ReturnType<SlackPublisher['publishMessage']>>
    try {
        outcome = await createPublisher().publishMessage({
            botToken,
            channelId: destination.id,
            text,
            ...optional.options,
            ...(teamUrl === null ? {} : { teamUrl }),
        })
    } catch {
        return ambiguousFailure('The Slack message publication outcome is unknown')
    }

    if (outcome.type === 'permanent_failure' && outcome.code === 'authentication_required') {
        await execution.credentials.markPublisherCredentialReconnectRequired(
            target.projectId,
            target.credentialId
        )
    }
    return outcome
}

function readSlackTeamUrl(endpointUrl: string | null): string | null {
    if (endpointUrl === null) return null
    try {
        return normalizeSlackTeamUrl(endpointUrl)
    } catch {
        return null
    }
}

function toSlackDestination(
    value: PublisherExecutionTarget['destination']
): { readonly type: 'channel'; readonly id: string } | null {
    if (value === null || value.type !== 'channel') return null
    const id = value.id.trim()
    return isSlackChannelId(id) ? { type: 'channel', id } : null
}
