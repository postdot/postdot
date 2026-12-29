import { QuoteTargetError } from '@postdot/core'
import type { ExternalEffectOutcome } from '@postdot/core'
import type { PublisherExecutionTarget } from '@postdot/db'
import {
    refreshAccessToken,
    type OAuthAuthorizationServer,
    type OAuthClientAuthentication,
} from '@postdot/oauth'
import {
    X_EARLIER_MAX_IMAGES,
    X_GALLERY_EXECUTION_CONTRACT_REVISION,
    X_MAX_IMAGES,
    X_EXECUTION_CONTRACT_REVISION,
    X_MAX_IMAGE_BYTES,
    X_MEDIA_CATEGORY_TWEET_GIF,
    X_PROVIDER,
    X_UPLOADED_MEDIA_REUSE_TTL_MS,
    createXPublisher,
    isXPostTextValid,
    parseXPostText,
    readXTextContent,
    type XFetcher,
    type XOperationFailure,
    type XPublishOutcome,
    type XPublisher,
} from '@postdot/x'

import {
    ambiguousFailure,
    permanentFailure,
    retryableFailure,
} from '../../modules/workflow/outcomes'
import { effectFetcher } from '../../modules/workflow/providers/effect-fetcher'
import {
    gifUploadAllowed,
    gifUploadFile,
    type GifPlatformLimits,
} from '../../modules/workflow/providers/gif-upload'
import { openVerifiedPinnedMedia } from '../../modules/workflow/providers/media-integrity'
import type {
    BuiltInProviderAdapter,
    BuiltInProviderExecutionInput,
    ProviderGifInput,
    ProviderMediaDeliveryPort,
} from '../../modules/workflow/providers/registry'
import { quotePolicy } from './quote'

export interface XOAuthConfig {
    readonly authorizationServer: OAuthAuthorizationServer
    readonly clientId: string
    readonly clientAuthentication: OAuthClientAuthentication
}

export interface XProviderAdapterOptions {
    readonly oauth?: XOAuthConfig
    readonly resolveOAuth?: (
        providerApplicationId: string | null
    ) => Promise<XOAuthConfig | undefined>
    readonly publisher?: XPublisher
    readonly createPublisher?: () => XPublisher
    readonly fetcher?: XFetcher
    readonly refreshAccessToken?: typeof refreshAccessToken
    /**
     * Whether the X application that issued the credential has quote posts on. Without it,
     * quotes stay off: X removed them from self-serve API plans.
     */
    readonly quotePostsEnabled?: (providerApplicationId: string | null) => Promise<boolean>
}

export function createXProviderAdapter(
    options: XProviderAdapterOptions = {}
): BuiltInProviderAdapter {
    return {
        providerId: X_PROVIDER,
        contractId: X_PROVIDER,
        revision: X_EXECUTION_CONTRACT_REVISION,
        execute: input => executeXPublication({ input, options }),
    }
}

async function executeXPublication(input: {
    readonly input: BuiltInProviderExecutionInput
    readonly options: XProviderAdapterOptions
}): Promise<ExternalEffectOutcome> {
    const { input: execution, options } = input
    const target = execution.target
    const limit =
        target.profile.execution.kind === 'built_in' &&
        target.profile.execution.revision === X_GALLERY_EXECUTION_CONTRACT_REVISION
            ? X_MAX_IMAGES
            : X_EARLIER_MAX_IMAGES
    if (target.media.length > limit)
        return permanentFailure(`This X channel accepts at most ${limit} photos per message`)

    const destination = toXDestination(target.destination)
    if (destination === null || destination.id !== target.externalAccountId) {
        return permanentFailure('The X publication destination is unavailable')
    }

    const prepared = await execution.credentials.withPublisherCredentialRefresh(
        target.projectId,
        target.credentialId,
        async context => {
            if (!context)
                return {
                    kind: 'failed',
                    outcome: permanentFailure('The publisher credential is unavailable'),
                } as const
            const applicationId = context.credential.providerApplicationId ?? null
            if (
                target.content.quoteUrl !== undefined &&
                !(await options.quotePostsEnabled?.(applicationId))
            ) {
                return {
                    kind: 'failed',
                    outcome: permanentFailure(quotePolicy.applicationOptIn.refusal),
                } as const
            }

            const secrets = context.secrets
            const oauth = options.resolveOAuth
                ? await options.resolveOAuth(applicationId)
                : options.oauth

            let accessToken = secrets.accessToken
            if (
                context.credential.expiresAt !== null &&
                context.credential.expiresAt <= context.now()
            ) {
                if (secrets.refreshToken === null || oauth === undefined) {
                    await context.markReconnectRequired()
                    return {
                        kind: 'failed',
                        outcome: permanentFailure(
                            'The X publisher credential requires reconnection'
                        ),
                    } as const
                }

                try {
                    const refreshed = await (options.refreshAccessToken ?? refreshAccessToken)({
                        authorizationServer: oauth.authorizationServer,
                        clientId: oauth.clientId,
                        clientAuthentication: oauth.clientAuthentication,
                        refreshToken: secrets.refreshToken,
                        fetcher: effectFetcher(
                            execution.signal,
                            options.fetcher,
                            execution.assertActive
                        ),
                    })
                    const replaced = await context.replaceTokens({
                        accessToken: refreshed.accessToken,
                        refreshToken: refreshed.refreshToken ?? undefined,
                        expiresAt: expiryFromSeconds(refreshed.expiresInSeconds, context.now()),
                    })
                    if (replaced.kind !== 'updated') {
                        return {
                            kind: 'failed',
                            outcome: retryableFailure(
                                'The refreshed X credential could not be persisted'
                            ),
                        } as const
                    }
                    accessToken = refreshed.accessToken
                } catch {
                    if (!execution.signal?.aborted) await context.markReconnectRequired()
                    return {
                        kind: 'failed',
                        outcome: permanentFailure(
                            'The X publisher credential could not be refreshed'
                        ),
                    } as const
                }
            }

            return {
                kind: 'ready',
                accessToken,
                markReconnectRequired: context.markReconnectRequired,
            } as const
        },
        execution.signal
    )
    if (prepared.kind === 'failed') return prepared.outcome
    const accessToken = prepared.accessToken

    if (accessToken.trim().length === 0) {
        return permanentFailure('The X publisher access token is unavailable')
    }

    const publisher =
        options.publisher ??
        (options.createPublisher !== undefined
            ? options.createPublisher()
            : createXPublisher({
                  fetcher: effectFetcher(execution.signal, options.fetcher, execution.assertActive),
              }))

    const text = readXTextContent(target.content)
    if (text === null) {
        return permanentFailure('The execution revision has no X post text')
    }
    if (!isXPostTextValid(text)) {
        const parsed = parseXPostText(text)
        if (parsed.hasInvalidCharacters) {
            return permanentFailure('The X post text contains characters that X does not allow')
        }
        return permanentFailure(
            parsed.weightedLength === null
                ? 'The X post text cannot be measured by twitter-text'
                : `The X post text exceeds the 280 weighted-character limit (weighted length ${parsed.weightedLength})`
        )
    }

    let quoteId: string | undefined
    if (target.content.quoteUrl !== undefined) {
        try {
            quotePolicy.check(target.content, target.media.length > 0)
            quoteId = await quotePolicy.resolve(target.content.quoteUrl, {
                accessToken,
                endpointUrl: null,
                fetcher: effectFetcher(execution.signal, options.fetcher, execution.assertActive),
            })
        } catch (error) {
            if (!(error instanceof QuoteTargetError)) throw error
            return permanentFailure(error.message)
        }
    }

    const mediaResult = await prepareXMedia({
        target,
        accessToken,
        publisher,
        media: execution.media,
        providerMediaDeliveryStore: execution.providerMediaDeliveryStore,
        now: execution.now,
    })
    if (mediaResult.kind !== 'ready') {
        if (isXAuthenticationFailure(mediaResult.outcome)) {
            await prepared.markReconnectRequired()
        }
        return mediaResult.outcome
    }

    const gifMediaIds = await uploadXGif({
        gif: execution.gif,
        reportGifOmission: execution.reportGifOmission,
        accessToken,
        publisher,
        hasImages: mediaResult.mediaIds.length > 0,
    })

    let outcome: XPublishOutcome
    try {
        outcome = await publisher.publishTweet({
            accessToken,
            text,
            replyToId: execution.threadMessage?.parent.externalId,
            mediaIds: [...mediaResult.mediaIds, ...gifMediaIds],
            quoteId,
            madeWithAi: target.content.madeWithAi === true,
        })
    } catch {
        return ambiguousFailure('The X tweet publication outcome is unknown')
    }

    if (outcome.type === 'permanent_failure' && outcome.code === 'authentication_required') {
        await prepared.markReconnectRequired()
    }

    return outcome
}

/** What a reply takes from the first message: the label speaks of the media, wherever they are. */
export function xContinuationContent({ text, madeWithAi }: Readonly<Record<string, unknown>>) {
    return { text, ...(madeWithAi === undefined ? {} : { madeWithAi }) }
}

const xGifLimits: GifPlatformLimits = { maxBytes: 5 * 1024 * 1024, contentTypes: ['image/gif'] }

/**
 * Uploads the channel's GIF through X's own media pipeline, at publish time.
 *
 * The bytes were downloaded moments ago inside the same claimed effect and exist only for this
 * request. Anything X will not take is reported and the tweet goes out without the GIF: a GIF
 * is never a reason to lose the post.
 */
export async function uploadXGif(input: {
    readonly gif?: ProviderGifInput
    readonly reportGifOmission?: (
        reason: 'reupload_failed' | 'attachment_conflict'
    ) => Promise<void>
    readonly accessToken: string
    readonly publisher: XPublisher
    /** X takes photos or one GIF, never both, and would refuse the whole post. */
    readonly hasImages?: boolean
}): Promise<readonly string[]> {
    const { gif } = input
    if (gif === undefined) return []
    if (input.hasImages) {
        await input.reportGifOmission?.('attachment_conflict')
        return []
    }
    if (!gifUploadAllowed(gif, xGifLimits)) {
        await input.reportGifOmission?.('reupload_failed')
        return []
    }
    const file = gifUploadFile(gif)
    let upload: Awaited<ReturnType<XPublisher['uploadMedia']>>
    try {
        upload = await input.publisher.uploadMedia(input.accessToken, {
            contentType: 'image/gif',
            mediaCategory: X_MEDIA_CATEGORY_TWEET_GIF,
            size: file.size,
            filename: file.filename,
            accessibilityText: file.accessibilityText,
            stream: file.stream,
        })
    } catch {
        await input.reportGifOmission?.('reupload_failed')
        return []
    }
    if (upload.type !== 'uploaded') {
        await input.reportGifOmission?.('reupload_failed')
        return []
    }
    return [upload.remoteMediaId]
}

async function prepareXMedia(input: {
    readonly target: PublisherExecutionTarget
    readonly accessToken: string
    readonly publisher: XPublisher
    readonly media: BuiltInProviderExecutionInput['media']
    readonly providerMediaDeliveryStore: ProviderMediaDeliveryPort
    readonly now: number
}): Promise<
    | { readonly kind: 'ready'; readonly mediaIds: readonly string[] }
    | { readonly kind: 'failed'; readonly outcome: ExternalEffectOutcome }
> {
    if (input.target.media.length === 0) return { kind: 'ready', mediaIds: [] }
    if (input.media === undefined) {
        return {
            kind: 'failed',
            outcome: permanentFailure('Media lifecycle service is required for X image posts'),
        }
    }

    const mediaIds: string[] = []
    for (const targetMedia of input.target.media) {
        if (
            targetMedia.family !== 'image' ||
            (targetMedia.contentType !== 'image/jpeg' && targetMedia.contentType !== 'image/png')
        ) {
            return {
                kind: 'failed',
                outcome: permanentFailure('X image posts support JPEG and PNG images only'),
            }
        }
        if (targetMedia.byteSize > X_MAX_IMAGE_BYTES) {
            return {
                kind: 'failed',
                outcome: permanentFailure('The X image exceeds the maximum 5MB image limit'),
            }
        }

        const delivery = await input.providerMediaDeliveryStore.reserve({
            projectId: input.target.projectId,
            executionMediaId: targetMedia.id,
            publisherId: input.target.publisherId,
            providerId: X_PROVIDER,
            at: input.now,
        })
        if (delivery.state === 'ambiguous') {
            return {
                kind: 'failed',
                outcome: ambiguousFailure(
                    delivery.errorMessage ?? 'The X media delivery requires reconciliation'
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
                    outcome: permanentFailure('The X media delivery disappeared'),
                }
            }
            current = retried
        }

        if (current.state === 'uploaded' && current.remoteMediaId !== null) {
            if (
                isXMediaCheckpointFresh(
                    current.completedAt,
                    current.remoteMediaExpiresAt,
                    input.now
                )
            ) {
                mediaIds.push(current.remoteMediaId)
                continue
            }
            // The provider expiry, when available, or Postdot's conservative
            // reuse horizon (see X_UPLOADED_MEDIA_REUSE_TTL_MS) has elapsed.
            // The provider effect is unknown, so this requires explicit
            // reconciliation instead of silently reusing a stale identifier.
            return {
                kind: 'failed',
                outcome: ambiguousFailure(
                    'The X media checkpoint expired and requires reconciliation'
                ),
            }
        }

        if (current.state === 'uploading') {
            return failXMediaDelivery(
                input.providerMediaDeliveryStore,
                input.target.projectId,
                current.id,
                'upload_in_progress',
                'The X image upload has no durable provider identifier',
                true,
                input.now
            )
        }

        const started = await input.providerMediaDeliveryStore.start({
            projectId: input.target.projectId,
            deliveryId: current.id,
            at: input.now,
        })
        if (started === null || started.state !== 'uploading') {
            return {
                kind: 'failed',
                outcome: permanentFailure('The X media delivery could not be started'),
            }
        }

        let opened: Awaited<
            ReturnType<NonNullable<typeof input.media>['openRepresentationContent']>
        >
        try {
            opened = await openVerifiedPinnedMedia(input.media, input.target.projectId, targetMedia)
        } catch {
            return failXMediaDelivery(
                input.providerMediaDeliveryStore,
                input.target.projectId,
                started.id,
                'media_read_failure',
                'The pinned X image could not be read; retry is safe',
                false,
                input.now
            )
        }
        if (opened === null) {
            return failXMediaDelivery(
                input.providerMediaDeliveryStore,
                input.target.projectId,
                started.id,
                'media_unavailable',
                'The pinned X image is unavailable or changed',
                false,
                input.now
            )
        }

        let upload: Awaited<ReturnType<XPublisher['uploadMedia']>>
        try {
            upload = await input.publisher.uploadMedia(input.accessToken, {
                contentType: targetMedia.contentType,
                size: targetMedia.byteSize,
                filename: targetMedia.originalFilename,
                accessibilityText: targetMedia.accessibilityText,
                stream: opened.stream,
            })
        } catch {
            return failXMediaDelivery(
                input.providerMediaDeliveryStore,
                input.target.projectId,
                started.id,
                'upload_exception',
                'The X media upload outcome is unknown',
                true,
                input.now
            )
        }

        if (upload.type !== 'uploaded') {
            if (upload.type === 'ambiguous' && upload.remoteMediaId !== undefined) {
                await input.providerMediaDeliveryStore.recordRemoteMediaId({
                    projectId: input.target.projectId,
                    deliveryId: started.id,
                    remoteMediaId: upload.remoteMediaId,
                    at: input.now,
                })
            }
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
                        ? ambiguousFailure('The X media delivery state could not be persisted')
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
                outcome: ambiguousFailure('The X media provider identifier could not be persisted'),
            }
        }

        const completed = await input.providerMediaDeliveryStore.complete({
            projectId: input.target.projectId,
            deliveryId: started.id,
            remoteMediaId: upload.remoteMediaId,
            remoteMediaExpiresAt: expiryFromSeconds(upload.expiresAfterSecs, input.now),
            at: input.now,
        })
        if (completed?.state !== 'uploaded') {
            return {
                kind: 'failed',
                outcome: ambiguousFailure('The X media delivery could not be completed'),
            }
        }

        mediaIds.push(upload.remoteMediaId)
    }

    return { kind: 'ready', mediaIds }
}

async function failXMediaDelivery(
    store: ProviderMediaDeliveryPort,
    projectId: string,
    deliveryId: string,
    errorCode: string,
    errorMessage: string,
    ambiguous: boolean,
    at: number
): Promise<{ readonly kind: 'failed'; readonly outcome: ExternalEffectOutcome }> {
    try {
        const failed = await store.fail({
            projectId,
            deliveryId,
            errorCode,
            errorMessage,
            ambiguous,
            at,
        })
        if (failed === null) {
            return {
                kind: 'failed',
                outcome: ambiguousFailure('The X media delivery state could not be persisted'),
            }
        }
    } catch {
        return {
            kind: 'failed',
            outcome: ambiguousFailure('The X media delivery state could not be persisted'),
        }
    }
    return {
        kind: 'failed',
        outcome: ambiguous ? ambiguousFailure(errorMessage) : retryableFailure(errorMessage),
    }
}

function isXMediaCheckpointFresh(
    completedAt: number | null,
    remoteMediaExpiresAt: number | null,
    now: number
): boolean {
    if (completedAt === null) return false
    const age = now - completedAt
    const providerExpiryIsFresh = remoteMediaExpiresAt === null || now < remoteMediaExpiresAt
    return age >= 0 && age <= X_UPLOADED_MEDIA_REUSE_TTL_MS && providerExpiryIsFresh
}

function isXAuthenticationFailure(outcome: ExternalEffectOutcome): boolean {
    return (
        outcome.type === 'permanent_failure' &&
        'code' in outcome &&
        (outcome as XOperationFailure).code === 'authentication_required'
    )
}

function toXDestination(
    value: PublisherExecutionTarget['destination']
): { readonly type: 'account'; readonly id: string } | null {
    if (value === null || value.type !== 'account') return null
    const id = value.id.trim()
    return id.length > 0 && !/\s/.test(id) ? { type: 'account', id } : null
}

function expiryFromSeconds(seconds: number | null, now: number): number | null {
    if (seconds === null || !Number.isSafeInteger(seconds) || seconds <= 0) return null
    const expiry = now + seconds * 1_000
    return Number.isSafeInteger(expiry) ? expiry : null
}
