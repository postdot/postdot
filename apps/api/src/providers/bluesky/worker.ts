import { Agent, type BlobRef } from '@atproto/api'
import {
    BLUESKY_EXECUTION_CONTRACT_REVISION,
    BLUESKY_THREAD_REVISIONS,
    type BLUESKY_VIDEO_EXECUTION_CONTRACT_REVISION,
    BLUESKY_MAX_THUMBNAIL_BYTES,
    readBlueskyExternal,
    type BLUESKY_IMAGE_EXECUTION_CONTRACT_REVISION,
    BLUESKY_VIDEO_SCOPES,
    createBlueskyVideoService,
    BLUESKY_PROVIDER,
    createBlueskyPublisher,
    readBlueskyTextContent,
    restoreBlueskySession,
    type BlueskyOAuthClientMetadata,
} from '@postdot/bluesky'
import { QuoteTargetError } from '@postdot/core'
import type { ExternalEffectOutcome } from '@postdot/core'
import type { PublisherExecutionMedia, PublisherExecutionTarget } from '@postdot/db'

import {
    ambiguousFailure,
    permanentFailure,
    retryableFailure,
} from '../../modules/workflow/outcomes'
import { effectFetcher } from '../../modules/workflow/providers/effect-fetcher'
import { openVerifiedPinnedMedia } from '../../modules/workflow/providers/media-integrity'
import type {
    BuiltInProviderAdapter,
    BuiltInProviderExecutionInput,
    ProviderMediaDeliveryPort,
} from '../../modules/workflow/providers/registry'
import { restoreCredentialBlueskySession } from './credential-session'
import { quotePolicy } from './quote'
import { publishBlueskyVideo } from './video'

export interface BlueskyOAuthConfiguration {
    readonly clientMetadata: BlueskyOAuthClientMetadata
    readonly handleResolver: string
}

export interface BlueskyProviderAdapterOptions {
    readonly revision?:
        | typeof BLUESKY_EXECUTION_CONTRACT_REVISION
        | typeof BLUESKY_IMAGE_EXECUTION_CONTRACT_REVISION
        | typeof BLUESKY_VIDEO_EXECUTION_CONTRACT_REVISION
    readonly createVideoService?: typeof createBlueskyVideoService
    readonly oauth?: BlueskyOAuthConfiguration
    readonly resolveOAuth?: (
        providerApplicationId: string | null
    ) => Promise<BlueskyOAuthConfiguration | undefined>
    readonly restoreSession?: typeof restoreBlueskySession
    readonly createPublisher?: typeof createBlueskyPublisher
}

export function createBlueskyProviderAdapter(
    options: BlueskyProviderAdapterOptions = {}
): BuiltInProviderAdapter {
    return {
        providerId: BLUESKY_PROVIDER,
        contractId: BLUESKY_PROVIDER,
        revision: options.revision ?? BLUESKY_EXECUTION_CONTRACT_REVISION,
        execute: input =>
            executeBlueskyPublication({
                input,
                oauth: options.oauth,
                resolveOAuth: options.resolveOAuth,
                restoreSession: options.restoreSession ?? restoreBlueskySession,
                createPublisher: options.createPublisher ?? createBlueskyPublisher,
                createVideoService: options.createVideoService ?? createBlueskyVideoService,
                revision: options.revision ?? BLUESKY_EXECUTION_CONTRACT_REVISION,
            }),
    }
}

async function executeBlueskyPublication(input: {
    readonly input: BuiltInProviderExecutionInput
    readonly oauth: BlueskyOAuthConfiguration | undefined
    readonly resolveOAuth?: (
        providerApplicationId: string | null
    ) => Promise<BlueskyOAuthConfiguration | undefined>
    readonly restoreSession: typeof restoreBlueskySession
    readonly createPublisher: typeof createBlueskyPublisher
    readonly createVideoService: typeof createBlueskyVideoService
    readonly revision: string
}): Promise<ExternalEffectOutcome> {
    const { input: execution } = input
    const target = execution.target
    const destination = toBlueskyDestination(target.destination)
    if (destination === null) {
        return permanentFailure('The Bluesky publication destination is unavailable')
    }

    const external =
        target.content.external === undefined
            ? undefined
            : readBlueskyExternal(target.content.external)
    if (
        external === null ||
        (external !== undefined &&
            (input.revision !== BLUESKY_EXECUTION_CONTRACT_REVISION ||
                target.media.length > 1 ||
                target.media.some(
                    media =>
                        media.family !== 'image' || media.byteSize > BLUESKY_MAX_THUMBNAIL_BYTES
                )))
    )
        return permanentFailure(
            'Bluesky link cards require valid metadata and at most one image thumbnail of 1 MB, without video'
        )

    let restored: Awaited<ReturnType<typeof restoreBlueskySession>>
    try {
        restored = await restoreCredentialBlueskySession({
            projectId: target.projectId,
            credentialId: target.credentialId,
            accountId: destination.id,
            credentials: execution.credentials,
            restoreSession: input.restoreSession,
            signal: execution.signal,
            resolveOAuth: async applicationId => {
                const oauth = input.resolveOAuth
                    ? await input.resolveOAuth(applicationId)
                    : input.oauth
                return oauth === undefined
                    ? undefined
                    : {
                          clientMetadata: oauth.clientMetadata,
                          handleResolver: oauth.handleResolver,
                          fetch: Object.assign(
                              effectFetcher(execution.signal, undefined, execution.assertActive),
                              { preconnect: fetch.preconnect }
                          ),
                      }
            },
        })
    } catch {
        return permanentFailure('The Bluesky publisher session could not be restored')
    }
    if (restored.session.did !== destination.id)
        return permanentFailure('The Bluesky session does not match the publication destination')

    const text = readBlueskyTextContent(target.content)
    if (text === null) {
        return permanentFailure('The execution revision does not contain Bluesky post text')
    }

    let quote: Awaited<ReturnType<typeof quotePolicy.resolve>> | undefined
    if (target.content.quoteUrl !== undefined) {
        try {
            quotePolicy.check(target.content, target.media.length > 0)
            quote = await quotePolicy.resolve(target.content.quoteUrl, {
                accessToken: '',
                endpointUrl: null,
                fetcher: effectFetcher(execution.signal, undefined, execution.assertActive),
            })
        } catch (error) {
            if (!(error instanceof QuoteTargetError)) throw error
            return permanentFailure(error.message)
        }
    }

    if (target.media.some(item => item.family === 'video')) {
        if (input.revision === 'post-v1') {
            return permanentFailure('The historical Bluesky execution supports images only')
        }
        // Requested scopes and credential metadata are not proof of an actual grant.
        let tokenInfo: Awaited<ReturnType<typeof restored.session.getTokenInfo>>
        try {
            tokenInfo = await restored.session.getTokenInfo()
        } catch {
            return permanentFailure(
                'The Bluesky video permission could not be verified; reconnect the account'
            )
        }
        const granted = new Set(tokenInfo.scope.split(/\s+/))
        if (!BLUESKY_VIDEO_SCOPES.every(scope => granted.has(scope))) {
            return permanentFailure(
                'Reconnect the Bluesky account to authorize video publishing; text and images remain available'
            )
        }
        const agent = new Agent({
            did: restored.session.did,
            fetchHandler: effectFetcher(execution.signal, async (path, init) => {
                await execution.assertActive?.()
                return restored.session.fetchHandler(
                    typeof path === 'string' ? path : path instanceof URL ? path.href : path.url,
                    init
                )
            }),
        })
        return publishBlueskyVideo({
            execution,
            text,
            quote,
            service: input.createVideoService({
                agent,
                pdsUrl: tokenInfo.aud,
                fetcher: effectFetcher(execution.signal, undefined, execution.assertActive),
            }),
            publisher: input.createPublisher({
                includeCid:
                    target.profile.execution.kind === 'built_in' &&
                    BLUESKY_THREAD_REVISIONS.includes(target.profile.execution.revision),
                agent,
                annotateText: input.revision === BLUESKY_EXECUTION_CONTRACT_REVISION,
            }),
        })
    }

    const mediaResult = await prepareBlueskyMedia({
        target,
        media: execution.media,
        providerMediaDeliveryStore: execution.providerMediaDeliveryStore,
        now: execution.now,
    })
    if (mediaResult.kind !== 'ready') return mediaResult.outcome

    const publisherWithCheckpoints = input.createPublisher({
        includeCid:
            target.profile.execution.kind === 'built_in' &&
            BLUESKY_THREAD_REVISIONS.includes(target.profile.execution.revision),
        annotateText: input.revision === BLUESKY_EXECUTION_CONTRACT_REVISION,
        agent: new Agent({
            did: restored.session.did,
            fetchHandler: effectFetcher(execution.signal, async (path, init) => {
                await execution.assertActive?.()
                return restored.session.fetchHandler(
                    typeof path === 'string' ? path : path instanceof URL ? path.href : path.url,
                    init
                )
            }),
        }),
        onMediaUploaded: async ({ index, blob }) => {
            const prepared = mediaResult.media[index]
            if (prepared === undefined || prepared.remoteBlob !== undefined) {
                throw new Error('The Bluesky media upload checkpoint is out of sequence')
            }
            const remoteMediaId = serializeBlobRef(blob)
            const checkpoint = await execution.providerMediaDeliveryStore.recordRemoteMediaId({
                projectId: target.projectId,
                deliveryId: prepared.delivery.id,
                remoteMediaId,
                at: execution.now,
            })
            if (checkpoint?.remoteMediaId !== remoteMediaId) {
                throw new Error('The Bluesky media upload checkpoint could not be persisted')
            }
            const completed = await execution.providerMediaDeliveryStore.complete({
                projectId: target.projectId,
                deliveryId: prepared.delivery.id,
                remoteMediaId,
                at: execution.now,
            })
            if (completed?.state !== 'uploaded') {
                throw new Error('The Bluesky media delivery could not be completed')
            }
            prepared.remoteBlob = blob
        },
    })

    const outcome = await publisherWithCheckpoints.publish({
        text,
        quote,
        ...(execution.threadMessage
            ? {
                  reply: {
                      root: {
                          uri: execution.threadMessage.root.externalId,
                          cid: execution.threadMessage.root.externalCid!,
                      },
                      parent: {
                          uri: execution.threadMessage.parent.externalId,
                          cid: execution.threadMessage.parent.externalCid!,
                      },
                  },
              }
            : {}),
        ...(external === undefined ? {} : { external }),
        media: mediaResult.media.map(media => ({
            contentType: media.target.contentType as 'image/jpeg' | 'image/png',
            size: media.target.byteSize,
            accessibilityText: media.target.accessibilityText ?? '',
            width: media.target.width,
            height: media.target.height,
            ...(media.remoteBlob === undefined
                ? { stream: media.stream }
                : { remoteBlob: media.remoteBlob }),
        })),
    })

    for (const media of mediaResult.media) {
        if (media.remoteBlob !== undefined || media.delivery.state !== 'uploading') continue
        const failed = await execution.providerMediaDeliveryStore.fail({
            projectId: target.projectId,
            deliveryId: media.delivery.id,
            errorCode: outcome.type,
            errorMessage:
                outcome.type === 'published'
                    ? 'The Bluesky media upload did not finish'
                    : outcome.errorMessage,
            ambiguous: outcome.type === 'ambiguous',
            at: execution.now,
        })
        if (failed === null) {
            return ambiguousFailure('The Bluesky media delivery state could not be persisted')
        }
    }

    return outcome
}

interface PreparedBlueskyMedia {
    readonly target: PublisherExecutionMedia
    readonly delivery: Awaited<ReturnType<ProviderMediaDeliveryPort['reserve']>>
    readonly stream?: ReadableStream<Uint8Array>
    remoteBlob?: BlobRef
}

async function prepareBlueskyMedia(input: {
    readonly target: PublisherExecutionTarget
    readonly media: BuiltInProviderExecutionInput['media']
    readonly providerMediaDeliveryStore: ProviderMediaDeliveryPort
    readonly now: number
}): Promise<
    | { readonly kind: 'ready'; readonly media: PreparedBlueskyMedia[] }
    | { readonly kind: 'failed'; readonly outcome: ExternalEffectOutcome }
> {
    if (input.target.media.length === 0) return { kind: 'ready', media: [] }
    if (input.media === undefined) {
        return {
            kind: 'failed',
            outcome: permanentFailure(
                'Media lifecycle service is required for Bluesky image posts'
            ),
        }
    }

    const prepared: PreparedBlueskyMedia[] = []
    for (const targetMedia of input.target.media) {
        if (
            targetMedia.family !== 'image' ||
            (targetMedia.contentType !== 'image/jpeg' && targetMedia.contentType !== 'image/png')
        ) {
            return {
                kind: 'failed',
                outcome: permanentFailure('Bluesky posts support JPEG and PNG images only'),
            }
        }
        if (targetMedia.accessibilityText === null) {
            return {
                kind: 'failed',
                outcome: permanentFailure('Bluesky images require accessibility text'),
            }
        }

        const delivery = await input.providerMediaDeliveryStore.reserve({
            projectId: input.target.projectId,
            executionMediaId: targetMedia.id,
            publisherId: input.target.publisherId,
            providerId: BLUESKY_PROVIDER,
            at: input.now,
        })
        if (delivery.state === 'ambiguous') {
            return {
                kind: 'failed',
                outcome: ambiguousFailure(
                    delivery.errorMessage ?? 'The Bluesky media delivery requires reconciliation'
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
                    outcome: permanentFailure('The Bluesky media delivery disappeared'),
                }
            }
            current = retried
        }

        if (current.state === 'uploaded' && current.remoteMediaId !== null) {
            const remoteBlob = parseBlobRef(current.remoteMediaId)
            if (remoteBlob === null) {
                return {
                    kind: 'failed',
                    outcome: ambiguousFailure('The stored Bluesky media blob is invalid'),
                }
            }
            prepared.push({ target: targetMedia, delivery: current, remoteBlob })
            continue
        }

        if (current.state === 'uploading' && current.remoteMediaId !== null) {
            const completed = await input.providerMediaDeliveryStore.complete({
                projectId: input.target.projectId,
                deliveryId: current.id,
                remoteMediaId: current.remoteMediaId,
                at: input.now,
            })
            if (completed?.state === 'uploaded') {
                const remoteBlob = parseBlobRef(completed.remoteMediaId)
                if (remoteBlob !== null) {
                    prepared.push({ target: targetMedia, delivery: completed, remoteBlob })
                    continue
                }
            }
            return {
                kind: 'failed',
                outcome: ambiguousFailure('The Bluesky media delivery could not be resumed safely'),
            }
        }

        if (current.state === 'uploading') {
            return {
                kind: 'failed',
                outcome: ambiguousFailure(
                    'The Bluesky image upload has no durable provider identifier'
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
                outcome: permanentFailure('The Bluesky media delivery could not be started'),
            }
        }

        let opened: Awaited<
            ReturnType<NonNullable<typeof input.media>['openRepresentationContent']>
        >
        try {
            opened = await openVerifiedPinnedMedia(input.media, input.target.projectId, targetMedia)
        } catch {
            const failed = await input.providerMediaDeliveryStore.fail({
                projectId: input.target.projectId,
                deliveryId: started.id,
                errorCode: 'media_read_failure',
                errorMessage: 'The pinned Bluesky image could not be read; retry is safe',
                at: input.now,
            })
            return {
                kind: 'failed',
                outcome:
                    failed === null
                        ? ambiguousFailure(
                              'The Bluesky media delivery state could not be persisted'
                          )
                        : retryableFailure(
                              'The pinned Bluesky image could not be read; retry is safe'
                          ),
            }
        }
        if (opened === null) {
            const failed = await input.providerMediaDeliveryStore.fail({
                projectId: input.target.projectId,
                deliveryId: started.id,
                errorCode: 'media_unavailable',
                errorMessage: 'The pinned Bluesky image is unavailable or changed',
                at: input.now,
            })
            return {
                kind: 'failed',
                outcome:
                    failed === null
                        ? ambiguousFailure(
                              'The Bluesky media delivery state could not be persisted'
                          )
                        : permanentFailure(
                              failed.errorMessage ??
                                  'The pinned Bluesky image is unavailable or changed'
                          ),
            }
        }

        prepared.push({ target: targetMedia, delivery: started, stream: opened.stream })
    }

    return { kind: 'ready', media: prepared }
}

function toBlueskyDestination(
    value: PublisherExecutionTarget['destination']
): { readonly type: 'account'; readonly id: string } | null {
    if (value === null || value.type !== 'account') return null
    const id = value.id.trim()
    return /^did:[^\s:]+:[^\s]+$/.test(id) ? { type: 'account', id } : null
}

function serializeBlobRef(blob: BlobRef): string {
    const serialized = JSON.stringify(blob)
    if (serialized === undefined) throw new Error('The Bluesky blob reference is not serializable')
    return serialized
}

function parseBlobRef(value: string | null): BlobRef | null {
    if (value === null) return null
    try {
        const parsed = JSON.parse(value) as {
            readonly ref?: { readonly $link?: unknown }
            readonly mimeType?: unknown
            readonly size?: unknown
        }
        if (
            parsed === null ||
            typeof parsed !== 'object' ||
            parsed.ref === undefined ||
            typeof parsed.ref.$link !== 'string' ||
            typeof parsed.mimeType !== 'string' ||
            typeof parsed.size !== 'number' ||
            !Number.isSafeInteger(parsed.size) ||
            parsed.size <= 0
        ) {
            return null
        }
        return parsed as BlobRef
    } catch {
        return null
    }
}
