import type { ExternalEffectOutcome } from '@postdot/core'
import { createNetworkControlledFetcher } from '@postdot/custom-http'
import type { PublisherExecutionTarget } from '@postdot/db'
import {
    REDDIT_MAX_RESPONSE_BYTES,
    REDDIT_PROVIDER,
    createRedditPublisher,
    normalizeRedditAccessToken,
    normalizeRedditApiBaseUrl,
    normalizeRedditSubreddit,
    readRedditPostOptionalContent,
    readRedditTitleContent,
    type RedditFetcher,
    type RedditPublisher,
} from '@postdot/reddit'

import { ambiguousFailure, permanentFailure } from '../../modules/workflow/outcomes'
import { effectFetcher } from '../../modules/workflow/providers/effect-fetcher'
import type {
    BuiltInProviderAdapter,
    BuiltInProviderExecutionInput,
} from '../../modules/workflow/providers/registry'

export interface RedditProviderAdapterOptions {
    readonly createPublisher?: () => RedditPublisher
    readonly fetcher?: RedditFetcher
}

export function createRedditProviderAdapter(
    options: RedditProviderAdapterOptions = {}
): BuiltInProviderAdapter {
    return {
        providerId: REDDIT_PROVIDER,
        contractId: REDDIT_PROVIDER,
        revision: 'post-v1',
        execute: input =>
            executeRedditPublication({
                input,
                createPublisher:
                    options.createPublisher ??
                    (() =>
                        createRedditPublisher({
                            fetcher: effectFetcher(
                                input.signal,
                                options.fetcher ??
                                    createNetworkControlledFetcher({
                                        maxResponseBytes: REDDIT_MAX_RESPONSE_BYTES,
                                    }),
                                input.assertActive
                            ),
                        })),
            }),
    }
}

async function executeRedditPublication(input: {
    readonly input: BuiltInProviderExecutionInput
    readonly createPublisher: () => RedditPublisher
}): Promise<ExternalEffectOutcome> {
    const { input: execution, createPublisher } = input
    const target = execution.target
    const subreddit = toRedditSubreddit(target.destination)
    if (subreddit === null) {
        return permanentFailure('The Reddit publication destination is unavailable')
    }

    let apiBaseUrl: string | null = null
    if (target.endpointUrl !== null) {
        try {
            apiBaseUrl = normalizeRedditApiBaseUrl(target.endpointUrl)
        } catch {
            return permanentFailure('The Reddit API base URL is unavailable')
        }
    }

    const secrets = await execution.credentials.resolvePublisherCredentialSecrets(
        target.projectId,
        target.credentialId
    )
    if (secrets === null) {
        return permanentFailure('The Reddit publisher credential is unavailable')
    }
    let accessToken: string
    try {
        accessToken = normalizeRedditAccessToken(secrets.accessToken)
    } catch {
        return permanentFailure('The Reddit publisher credential is unavailable')
    }

    if (target.media.length > 0) {
        return permanentFailure('Reddit posts do not support media through Postdot yet')
    }

    const title = readRedditTitleContent(target.content)
    if (title === null) {
        return permanentFailure('The execution revision does not contain a Reddit post title')
    }

    const optional = readRedditPostOptionalContent(target.content)
    if (!optional.ok) {
        return permanentFailure(optional.message)
    }

    let outcome: Awaited<ReturnType<RedditPublisher['publishPost']>>
    try {
        outcome = await createPublisher().publishPost({
            accessToken,
            subreddit,
            title,
            ...optional.options,
            ...(apiBaseUrl === null ? {} : { apiBaseUrl }),
        })
    } catch {
        return ambiguousFailure('The Reddit post publication outcome is unknown')
    }

    if (outcome.type === 'permanent_failure' && outcome.code === 'authentication_required') {
        await execution.credentials.markPublisherCredentialReconnectRequired(
            target.projectId,
            target.credentialId
        )
    }
    return outcome
}

function toRedditSubreddit(value: PublisherExecutionTarget['destination']): string | null {
    if (value === null || value.type !== 'channel') return null
    try {
        return normalizeRedditSubreddit(value.id)
    } catch {
        return null
    }
}
