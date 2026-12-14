import type { ExternalEffectOutcome } from '@postdot/core'
import { createNetworkControlledFetcher } from '@postdot/custom-http'
import type { PublisherExecutionTarget } from '@postdot/db'
import {
    PIXELFED_MAX_ALT_TEXT_LENGTH,
    PIXELFED_MAX_RESPONSE_BYTES,
    PIXELFED_PROVIDER,
    createPixelfedPublisher,
    normalizePixelfedAccessToken,
    normalizePixelfedInstanceUrl,
    pixelfedMediaMimeTypes,
    readPixelfedStatusOptionalContent,
    readPixelfedTextContent,
    type PixelfedFetcher,
    type PixelfedPublisher,
} from '@postdot/pixelfed'

import { ambiguousFailure, permanentFailure } from '../../modules/workflow/outcomes'
import { effectFetcher } from '../../modules/workflow/providers/effect-fetcher'
import { openVerifiedPinnedMedia } from '../../modules/workflow/providers/media-integrity'
import type {
    BuiltInProviderAdapter,
    BuiltInProviderExecutionInput,
    ProviderMediaDeliveryPort,
} from '../../modules/workflow/providers/registry'

export interface PixelfedProviderAdapterOptions {
    readonly createPublisher?: () => PixelfedPublisher
    readonly fetcher?: PixelfedFetcher
}

function isPixelfedAuthenticationFailure(outcome: ExternalEffectOutcome): boolean {
    return (
        outcome.type === 'permanent_failure' && 'code' in outcome && outcome.code === 'unauthorized'
    )
}

export function createPixelfedProviderAdapter(
    options: PixelfedProviderAdapterOptions = {}
): BuiltInProviderAdapter {
    return {
        providerId: PIXELFED_PROVIDER,
        contractId: PIXELFED_PROVIDER,
        revision: 'photo-v1',
        execute: input =>
            executePixelfedPublication({
                input,
                createPublisher:
                    options.createPublisher ??
                    (() =>
                        createPixelfedPublisher({
                            fetcher: effectFetcher(
                                input.signal,
                                options.fetcher ??
                                    createNetworkControlledFetcher({
                                        maxResponseBytes: PIXELFED_MAX_RESPONSE_BYTES,
                                    }),
                                input.assertActive
                            ),
                        })),
            }),
    }
}

async function executePixelfedPublication(input: {
    readonly input: BuiltInProviderExecutionInput
    readonly createPublisher: () => PixelfedPublisher
}): Promise<ExternalEffectOutcome> {
    const { input: execution, createPublisher } = input
    const target = execution.target

    const destination = toPixelfedDestination(target.destination)
    if (destination === null || destination.id !== target.externalAccountId) {
        return permanentFailure('The Pixelfed publication destination is unavailable')
    }

    const instanceUrl = readPixelfedInstanceUrl(target.endpointUrl)
    if (instanceUrl === null) {
        return permanentFailure('The Pixelfed installation URL is unavailable')
    }

    const secrets = await execution.credentials.resolvePublisherCredentialSecrets(
        target.projectId,
        target.credentialId
    )
    if (secrets === null) {
        return permanentFailure('The Pixelfed publisher credential is unavailable')
    }
    let accessToken: string
    try {
        accessToken = normalizePixelfedAccessToken(secrets.accessToken)
    } catch {
        return permanentFailure('The Pixelfed publisher credential is unavailable')
    }

    const text = readPixelfedTextContent(target.content)
    if (text === null) {
        return permanentFailure('The execution revision does not contain Pixelfed caption text')
    }

    if (target.media.length === 0) {
        return permanentFailure('A Pixelfed post requires at least one photo or video')
    }

    const optional = readPixelfedStatusOptionalContent(target.content)
    if (!optional.ok) {
        return permanentFailure(optional.message)
    }

    const mediaResult = await preparePixelfedMedia({
        target,
        instanceUrl,
        accessToken,
        publisher: createPublisher(),
        media: execution.media,
        providerMediaDeliveryStore: execution.providerMediaDeliveryStore,
        now: execution.now,
    })
    if (mediaResult.kind !== 'ready') {
        if (isPixelfedAuthenticationFailure(mediaResult.outcome)) {
            await execution.credentials.markPublisherCredentialReconnectRequired(
                target.projectId,
                target.credentialId
            )
        }
        return mediaResult.outcome
    }

    let outcome: Awaited<ReturnType<PixelfedPublisher['publishStatus']>>
    try {
        outcome = await createPublisher().publishStatus({
            instanceUrl,
            accessToken,
            text,
            mediaIds: mediaResult.mediaIds,
            ...optional.options,
        })
    } catch {
        return ambiguousFailure('The Pixelfed post publication outcome is unknown')
    }

    if (outcome.type === 'permanent_failure' && outcome.code === 'unauthorized') {
        await execution.credentials.markPublisherCredentialReconnectRequired(
            target.projectId,
            target.credentialId
        )
    }
    return outcome
}

async function preparePixelfedMedia(input: {
    readonly target: PublisherExecutionTarget
    readonly instanceUrl: string
    readonly accessToken: string
    readonly publisher: PixelfedPublisher
    readonly media: BuiltInProviderExecutionInput['media']
    readonly providerMediaDeliveryStore: ProviderMediaDeliveryPort
    readonly now: number
}): Promise<
    | { readonly kind: 'ready'; readonly mediaIds: readonly string[] }
    | { readonly kind: 'failed'; readonly outcome: ExternalEffectOutcome }
> {
    if (input.media === undefined) {
        return {
            kind: 'failed',
            outcome: permanentFailure(
                'Media lifecycle service is required for Pixelfed image posts'
            ),
        }
    }

    const mediaIds: string[] = []
    for (const targetMedia of input.target.media) {
        if (!(pixelfedMediaMimeTypes as readonly string[]).includes(targetMedia.contentType)) {
            return {
                kind: 'failed',
                outcome: permanentFailure(
                    'Pixelfed posts support JPEG, PNG and WebP images or an MP4 video'
                ),
            }
        }
        if (targetMedia.accessibilityText !== null) {
            const accessibilityText = targetMedia.accessibilityText.trim()
            if (
                accessibilityText.length === 0 ||
                accessibilityText.length > PIXELFED_MAX_ALT_TEXT_LENGTH
            ) {
                return {
                    kind: 'failed',
                    outcome: permanentFailure('The Pixelfed alternative text is invalid'),
                }
            }
        }

        const delivery = await input.providerMediaDeliveryStore.reserve({
            projectId: input.target.projectId,
            executionMediaId: targetMedia.id,
            publisherId: input.target.publisherId,
            providerId: PIXELFED_PROVIDER,
            at: input.now,
        })
        if (delivery.state === 'ambiguous') {
            return {
                kind: 'failed',
                outcome: ambiguousFailure(
                    delivery.errorMessage ?? 'The Pixelfed media delivery requires reconciliation'
                ),
            }
        }

        let current = delivery
        if (current.state === 'failed') {
            const retried = await input.providerMediaDeliveryStore.retry({
                projectId: input.target.projectId,
                deliveryId: current.id,
                at: input.now,
            })
            if (retried === null) {
                return {
                    kind: 'failed',
                    outcome: permanentFailure('The Pixelfed media delivery disappeared'),
                }
            }
            current = retried
        }

        if (current.state === 'uploaded' && current.remoteMediaId !== null) {
            mediaIds.push(current.remoteMediaId)
            continue
        }

        if (current.state === 'uploading') {
            // Pixelfed returns the media identifier and URL in one response, so
            // an unfinished upload has no confirmation path: the remote item may
            // exist without a recorded URL and only an operator can reconcile it.
            return {
                kind: 'failed',
                outcome: ambiguousFailure(
                    current.remoteMediaId === null
                        ? 'The Pixelfed media upload has no durable provider identifier'
                        : 'The Pixelfed media upload URL was not recorded; reconcile before retrying'
                ),
            }
        }

        const started = await input.providerMediaDeliveryStore.start({
            projectId: input.target.projectId,
            deliveryId: current.id,
            at: input.now,
        })
        if (started === null || started.state !== 'uploading') {
            return {
                kind: 'failed',
                outcome: permanentFailure('The Pixelfed media delivery could not be started'),
            }
        }

        let opened: Awaited<
            ReturnType<NonNullable<typeof input.media>['openRepresentationContent']>
        >
        try {
            opened = await openVerifiedPinnedMedia(input.media, input.target.projectId, targetMedia)
        } catch {
            return failPixelfedMediaDelivery(
                input.providerMediaDeliveryStore,
                input.target.projectId,
                started.id,
                'media_read_failure',
                'The pinned Pixelfed media could not be read; retry is safe',
                false,
                input.now
            )
        }
        if (opened === null) {
            return failPixelfedMediaDelivery(
                input.providerMediaDeliveryStore,
                input.target.projectId,
                started.id,
                'media_unavailable',
                'The pinned Pixelfed media is unavailable or changed',
                false,
                input.now
            )
        }

        let upload: Awaited<ReturnType<PixelfedPublisher['uploadMedia']>>
        try {
            upload = await input.publisher.uploadMedia({
                instanceUrl: input.instanceUrl,
                accessToken: input.accessToken,
                contentType: targetMedia.contentType,
                size: targetMedia.byteSize,
                filename: targetMedia.originalFilename,
                accessibilityText: targetMedia.accessibilityText ?? '',
                stream: opened.stream,
            })
        } catch {
            return failPixelfedMediaDelivery(
                input.providerMediaDeliveryStore,
                input.target.projectId,
                started.id,
                'upload_exception',
                'The Pixelfed media upload outcome is unknown',
                true,
                input.now
            )
        }
        if (upload.type !== 'uploaded') {
            const failed = await input.providerMediaDeliveryStore.fail({
                projectId: input.target.projectId,
                deliveryId: started.id,
                errorCode: upload.code,
                errorMessage: upload.errorMessage,
                ambiguous: upload.type === 'ambiguous',
                at: input.now,
            })
            return {
                kind: 'failed',
                outcome:
                    failed === null
                        ? ambiguousFailure(
                              'The Pixelfed media delivery state could not be persisted'
                          )
                        : upload,
            }
        }

        const checkpoint = await input.providerMediaDeliveryStore.recordRemoteMediaId({
            projectId: input.target.projectId,
            deliveryId: started.id,
            remoteMediaId: upload.remoteMediaId,
            at: input.now,
        })
        if (checkpoint === null || checkpoint.remoteMediaId !== upload.remoteMediaId) {
            return {
                kind: 'failed',
                outcome: ambiguousFailure(
                    'The Pixelfed media provider identifier could not be persisted'
                ),
            }
        }

        const completed = await input.providerMediaDeliveryStore.complete({
            projectId: input.target.projectId,
            deliveryId: started.id,
            remoteMediaId: upload.remoteMediaId,
            remoteMediaUrl: upload.remoteMediaUrl,
            at: input.now,
        })
        if (completed?.state !== 'uploaded') {
            return {
                kind: 'failed',
                outcome: ambiguousFailure('The Pixelfed media delivery could not be completed'),
            }
        }

        mediaIds.push(upload.remoteMediaId)
    }

    return { kind: 'ready', mediaIds }
}

async function failPixelfedMediaDelivery(
    store: ProviderMediaDeliveryPort,
    projectId: string,
    deliveryId: string,
    errorCode: string,
    errorMessage: string,
    ambiguous: boolean,
    now: number
): Promise<{ readonly kind: 'failed'; readonly outcome: ExternalEffectOutcome }> {
    const failed = await store.fail({
        projectId,
        deliveryId,
        errorCode,
        errorMessage,
        ambiguous,
        at: now,
    })
    return {
        kind: 'failed',
        outcome:
            failed === null
                ? ambiguousFailure('The Pixelfed media delivery state could not be persisted')
                : ambiguous
                  ? ambiguousFailure(errorMessage)
                  : permanentFailure(errorMessage),
    }
}

function readPixelfedInstanceUrl(endpointUrl: string | null): string | null {
    if (endpointUrl === null) return null
    try {
        return normalizePixelfedInstanceUrl(endpointUrl)
    } catch {
        return null
    }
}

function toPixelfedDestination(
    value: PublisherExecutionTarget['destination']
): { readonly type: 'account'; readonly id: string } | null {
    if (value === null || value.type !== 'account') return null
    const id = value.id.trim()
    return id.length > 0 && !/\s/.test(id) ? { type: 'account', id } : null
}
