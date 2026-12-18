import type { ExternalEffectOutcome } from '@postdot/core'
import { createNetworkControlledFetcher } from '@postdot/custom-http'
import type { PublisherExecutionTarget } from '@postdot/db'
import {
    HASHNODE_MAX_IMAGES,
    HASHNODE_PROVIDER,
    createHashnodePublisher,
    normalizeHashnodePublicationHost,
    readHashnodeBodyContent,
    readHashnodePostOptionalContent,
    readHashnodeTitleContent,
    type HashnodeFetcher,
    type HashnodePublisher,
} from '@postdot/hashnode'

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

export interface HashnodeProviderAdapterOptions {
    readonly createPublisher?: () => HashnodePublisher
    readonly fetcher?: HashnodeFetcher
}

export function createHashnodeProviderAdapter(
    options: HashnodeProviderAdapterOptions = {}
): BuiltInProviderAdapter {
    return {
        providerId: HASHNODE_PROVIDER,
        contractId: HASHNODE_PROVIDER,
        revision: 'post-v1',
        execute: input =>
            executeHashnodePublication({
                input,
                createPublisher:
                    options.createPublisher ??
                    (() =>
                        createHashnodePublisher({
                            fetcher: effectFetcher(
                                input.signal,
                                options.fetcher ?? createNetworkControlledFetcher(),
                                input.assertActive
                            ),
                        })),
            }),
    }
}

async function executeHashnodePublication(input: {
    readonly input: BuiltInProviderExecutionInput
    readonly createPublisher: () => HashnodePublisher
}): Promise<ExternalEffectOutcome> {
    const { input: execution, createPublisher } = input
    const target = execution.target
    const destination = toHashnodeDestination(target.destination)
    if (destination === null || destination.id !== target.externalAccountId) {
        return permanentFailure('The Hashnode publication destination is unavailable')
    }

    if (readHashnodePublicationHost(target.endpointUrl) === null) {
        return permanentFailure('The Hashnode publication host is unavailable')
    }

    const secrets = await execution.credentials.resolvePublisherCredentialSecrets(
        target.projectId,
        target.credentialId
    )
    if (secrets === null) {
        return permanentFailure('The Hashnode publisher credential is unavailable')
    }
    if (secrets.accessToken.trim().length === 0) {
        return permanentFailure('The Hashnode publisher Personal Access Token is unavailable')
    }

    const title = readHashnodeTitleContent(target.content)
    if (title === null) {
        return permanentFailure('The execution revision does not contain a Hashnode post title')
    }
    const bodyText = readHashnodeBodyContent(target.content)
    if (bodyText === null) {
        return permanentFailure('The execution revision does not contain Hashnode post content')
    }

    const optional = readHashnodePostOptionalContent(target.content)
    if (!optional.ok) {
        return permanentFailure(optional.message)
    }

    const coverImageUrl = await resolveCoverImageUrl(execution)
    if (coverImageUrl.kind === 'failed') return coverImageUrl.outcome

    let outcome: Awaited<ReturnType<HashnodePublisher['publishPost']>>
    try {
        outcome = await createPublisher().publishPost({
            accessToken: secrets.accessToken,
            publicationId: destination.id,
            title,
            contentMarkdown: bodyText,
            ...optional.options,
            ...(coverImageUrl.url === undefined ? {} : { coverImageUrl: coverImageUrl.url }),
        })
    } catch {
        return ambiguousFailure('The Hashnode post publication outcome is unknown')
    }

    if (outcome.type === 'permanent_failure' && outcome.code === 'authentication_required') {
        await execution.credentials.markPublisherCredentialReconnectRequired(
            target.projectId,
            target.credentialId
        )
    }
    return outcome
}

function readHashnodePublicationHost(endpointUrl: string | null): string | null {
    if (endpointUrl === null) return null
    try {
        return normalizeHashnodePublicationHost(endpointUrl)
    } catch {
        return null
    }
}

async function resolveCoverImageUrl(
    input: BuiltInProviderExecutionInput
): Promise<
    | { readonly kind: 'ready'; readonly url?: string }
    | { readonly kind: 'failed'; readonly outcome: ExternalEffectOutcome }
> {
    if (input.target.media.length === 0) return { kind: 'ready' }
    if (input.target.media.length > HASHNODE_MAX_IMAGES) {
        return {
            kind: 'failed',
            outcome: permanentFailure(
                `Hashnode posts support at most ${HASHNODE_MAX_IMAGES} image`
            ),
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
            outcome: permanentFailure('Hashnode posts support JPEG, PNG, WebP and GIF images only'),
        }
    }
    if (input.resolveMediaUrl === undefined) {
        return {
            kind: 'failed',
            outcome: permanentFailure(
                'Hashnode image publishing requires signed public media delivery'
            ),
        }
    }

    let url: string | null
    try {
        url = await input.resolveMediaUrl(media, { projectId: input.target.projectId })
    } catch {
        return {
            kind: 'failed',
            outcome: retryableFailure(
                'The Hashnode media URL could not be prepared; retry is safe'
            ),
        }
    }
    if (url === null || !isHttpUrl(url)) {
        return {
            kind: 'failed',
            outcome: permanentFailure('The Hashnode cover image URL is unavailable'),
        }
    }
    return { kind: 'ready', url }
}

function toHashnodeDestination(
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
