import type { ExternalEffectOutcome } from '@postdot/core'
import { createNetworkControlledFetcher } from '@postdot/custom-http'
import type { PublisherExecutionTarget } from '@postdot/db'
import {
    DISCOURSE_PROVIDER,
    createDiscoursePublisher,
    normalizeDiscourseSiteUrl,
    parseDiscourseCredentials,
    readDiscourseBodyContent,
    readDiscourseTitleContent,
    type DiscourseFetcher,
    type DiscoursePublisher,
} from '@postdot/discourse'

import { ambiguousFailure, permanentFailure } from '../../modules/workflow/outcomes'
import { effectFetcher } from '../../modules/workflow/providers/effect-fetcher'
import type {
    BuiltInProviderAdapter,
    BuiltInProviderExecutionInput,
} from '../../modules/workflow/providers/registry'

export interface DiscourseProviderAdapterOptions {
    readonly createPublisher?: () => DiscoursePublisher
    readonly fetcher?: DiscourseFetcher
}

export function createDiscourseProviderAdapter(
    options: DiscourseProviderAdapterOptions = {}
): BuiltInProviderAdapter {
    return {
        providerId: DISCOURSE_PROVIDER,
        contractId: DISCOURSE_PROVIDER,
        revision: 'post-v1',
        execute: input =>
            executeDiscoursePublication({
                input,
                createPublisher:
                    options.createPublisher ??
                    (() =>
                        createDiscoursePublisher({
                            fetcher: effectFetcher(
                                input.signal,
                                options.fetcher ?? createNetworkControlledFetcher(),
                                input.assertActive
                            ),
                        })),
            }),
    }
}

async function executeDiscoursePublication(input: {
    readonly input: BuiltInProviderExecutionInput
    readonly createPublisher: () => DiscoursePublisher
}): Promise<ExternalEffectOutcome> {
    const { input: execution, createPublisher } = input
    const target = execution.target
    const destination = toDiscourseDestination(target.destination)
    if (destination === null || destination.id !== target.externalAccountId) {
        return permanentFailure('The Discourse publication destination is unavailable')
    }

    const siteUrl = readDiscourseSiteUrl(target.endpointUrl)
    if (siteUrl === null) {
        return permanentFailure('The Discourse site URL is unavailable')
    }

    if (target.media.length > 0) {
        return permanentFailure('Discourse posts do not support media through Postdot yet')
    }

    const secrets = await execution.credentials.resolvePublisherCredentialSecrets(
        target.projectId,
        target.credentialId
    )
    if (secrets === null) {
        return permanentFailure('The Discourse publisher credential is unavailable')
    }
    const credentials = parseDiscourseCredentials(secrets.accessToken)
    if (credentials === null) {
        return permanentFailure('The Discourse publisher credential is unavailable')
    }

    const title = readDiscourseTitleContent(target.content)
    if (title === null) {
        return permanentFailure('The execution revision does not contain a Discourse post title')
    }
    const bodyText = readDiscourseBodyContent(target.content)
    if (bodyText === null) {
        return permanentFailure('The execution revision does not contain Discourse post content')
    }

    let outcome: Awaited<ReturnType<DiscoursePublisher['publishPost']>>
    try {
        outcome = await createPublisher().publishPost({
            siteUrl,
            apiUsername: credentials.apiUsername,
            apiKey: credentials.apiKey,
            title,
            bodyText,
            ...(credentials.categoryId === null ? {} : { categoryId: credentials.categoryId }),
        })
    } catch {
        return ambiguousFailure('The Discourse post publication outcome is unknown')
    }

    if (outcome.type === 'permanent_failure' && outcome.code === 'authentication_required') {
        await execution.credentials.markPublisherCredentialReconnectRequired(
            target.projectId,
            target.credentialId
        )
    }
    return outcome
}

function readDiscourseSiteUrl(endpointUrl: string | null): string | null {
    if (endpointUrl === null) return null
    try {
        return normalizeDiscourseSiteUrl(endpointUrl)
    } catch {
        return null
    }
}

function toDiscourseDestination(
    value: PublisherExecutionTarget['destination']
): { readonly type: 'account'; readonly id: string } | null {
    if (value === null || value.type !== 'account') return null
    const id = value.id.trim()
    return id.length > 0 && !/\s/.test(id) ? { type: 'account', id } : null
}
