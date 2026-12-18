import type { ExternalEffectOutcome } from '@postdot/core'
import { createNetworkControlledFetcher } from '@postdot/custom-http'
import type { PublisherExecutionTarget } from '@postdot/db'
import {
    WORDPRESS_PROVIDER,
    createWordPressPublisher,
    normalizeWordPressSiteUrl,
    parseWordPressCredentials,
    readWordPressBodyContent,
    readWordPressPostOptionalContent,
    readWordPressTitleContent,
    type WordPressFetcher,
    type WordPressPublisher,
} from '@postdot/wordpress'

import { ambiguousFailure, permanentFailure } from '../../modules/workflow/outcomes'
import { effectFetcher } from '../../modules/workflow/providers/effect-fetcher'
import type {
    BuiltInProviderAdapter,
    BuiltInProviderExecutionInput,
} from '../../modules/workflow/providers/registry'

export interface WordPressProviderAdapterOptions {
    readonly createPublisher?: () => WordPressPublisher
    readonly fetcher?: WordPressFetcher
}

export function createWordPressProviderAdapter(
    options: WordPressProviderAdapterOptions = {}
): BuiltInProviderAdapter {
    return {
        providerId: WORDPRESS_PROVIDER,
        contractId: WORDPRESS_PROVIDER,
        revision: 'post-v1',
        execute: input =>
            executeWordPressPublication({
                input,
                createPublisher:
                    options.createPublisher ??
                    (() =>
                        createWordPressPublisher({
                            fetcher: effectFetcher(
                                input.signal,
                                options.fetcher ?? createNetworkControlledFetcher(),
                                input.assertActive
                            ),
                        })),
            }),
    }
}

async function executeWordPressPublication(input: {
    readonly input: BuiltInProviderExecutionInput
    readonly createPublisher: () => WordPressPublisher
}): Promise<ExternalEffectOutcome> {
    const { input: execution, createPublisher } = input
    const target = execution.target
    const destination = toWordPressDestination(target.destination)
    if (destination === null || destination.id !== target.externalAccountId) {
        return permanentFailure('The WordPress publication destination is unavailable')
    }

    const siteUrl = readWordPressSiteUrl(target.endpointUrl)
    if (siteUrl === null) {
        return permanentFailure('The WordPress site URL is unavailable')
    }

    if (target.media.length > 0) {
        return permanentFailure('WordPress posts do not support images through Postdot yet')
    }

    const secrets = await execution.credentials.resolvePublisherCredentialSecrets(
        target.projectId,
        target.credentialId
    )
    if (secrets === null) {
        return permanentFailure('The WordPress publisher credential is unavailable')
    }
    const credentials = parseWordPressCredentials(secrets.accessToken)
    if (credentials === null) {
        return permanentFailure('The WordPress publisher credential is unavailable')
    }

    const title = readWordPressTitleContent(target.content)
    if (title === null) {
        return permanentFailure('The execution revision does not contain a WordPress post title')
    }
    const bodyText = readWordPressBodyContent(target.content)
    if (bodyText === null) {
        return permanentFailure('The execution revision does not contain WordPress post content')
    }

    const optional = readWordPressPostOptionalContent(target.content)
    if (!optional.ok) {
        return permanentFailure(optional.message)
    }

    let outcome: Awaited<ReturnType<WordPressPublisher['publishPost']>>
    try {
        outcome = await createPublisher().publishPost({
            siteUrl,
            username: credentials.username,
            applicationPassword: credentials.applicationPassword,
            title,
            bodyText,
            ...optional.options,
        })
    } catch {
        return ambiguousFailure('The WordPress post publication outcome is unknown')
    }

    if (outcome.type === 'permanent_failure' && outcome.code === 'authentication_required') {
        await execution.credentials.markPublisherCredentialReconnectRequired(
            target.projectId,
            target.credentialId
        )
    }
    return outcome
}

function readWordPressSiteUrl(endpointUrl: string | null): string | null {
    if (endpointUrl === null) return null
    try {
        return normalizeWordPressSiteUrl(endpointUrl)
    } catch {
        return null
    }
}

function toWordPressDestination(
    value: PublisherExecutionTarget['destination']
): { readonly type: 'account'; readonly id: string } | null {
    if (value === null || value.type !== 'account') return null
    const id = value.id.trim()
    return id.length > 0 && !/\s/.test(id) ? { type: 'account', id } : null
}
