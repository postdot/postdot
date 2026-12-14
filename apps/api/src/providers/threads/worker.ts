import type { ExternalEffectOutcome } from '@postdot/core'
import { createNetworkControlledFetcher } from '@postdot/custom-http'
import type {
    ProviderMediaDelivery,
    PublisherCredentialRefreshContext,
    PublisherExecutionMedia,
} from '@postdot/db'
import {
    THREADS_EXECUTION_CONTRACT_REVISION,
    THREADS_MAX_ALT_TEXT_LENGTH,
    THREADS_MAX_IMAGE_BYTES,
    THREADS_MAX_RESPONSE_BYTES,
    THREADS_MAX_VIDEO_BYTES,
    THREADS_PROVIDER,
    ThreadsOAuthError,
    createThreadsPublisher,
    isThreadsMediaUrl,
    isThreadsUserId,
    normalizeThreadsAccessToken,
    readThreadsMediaAssetIds,
    readThreadsTextContent,
    refreshThreadsAccessToken,
    type ThreadsFetcher,
    type ThreadsMediaInput,
    type ThreadsOperationFailure,
    type ThreadsPublisher,
} from '@postdot/threads'

import {
    ambiguousFailure,
    permanentFailure,
    retryableFailure,
} from '../../modules/workflow/outcomes'
import { effectFetcher } from '../../modules/workflow/providers/effect-fetcher'
import { verifyPinnedMediaContent } from '../../modules/workflow/providers/media-integrity'
import type {
    BuiltInProviderAdapter,
    BuiltInProviderExecutionInput,
    ProviderMediaDeliveryPort,
} from '../../modules/workflow/providers/registry'

/** Threads refreshes a long-lived token only once it is at least a day old. */
const minimumRefreshAgeMs = 24 * 60 * 60 * 1000
/**
 * Container preparation budgets, anchored at the durable delivery record so
 * a resumed execution cannot restart the window. Video processing takes far
 * longer than image preparation, so it gets the longer budget. A container
 * still preparing at the deadline fails instead of deferring forever.
 */
const imagePreparationBudgetMs = 5 * 60_000
const videoPreparationBudgetMs = 30 * 60_000
const carouselPreparationBudgetMs = 5 * 60_000
/** A preparing container resumes after this delay instead of polling in a loop. */
const containerPreparationResumeMs = 30_000

export interface ThreadsProviderAdapterOptions {
    readonly createPublisher?: () => ThreadsPublisher
    readonly fetcher?: ThreadsFetcher
}

export function createThreadsProviderAdapter(
    options: ThreadsProviderAdapterOptions = {}
): BuiltInProviderAdapter {
    return {
        providerId: THREADS_PROVIDER,
        contractId: THREADS_PROVIDER,
        revision: THREADS_EXECUTION_CONTRACT_REVISION,
        execute: input =>
            executeThreadsPublication({
                input,
                createPublisher:
                    options.createPublisher ??
                    (() =>
                        createThreadsPublisher({
                            signal: input.signal,
                            fetcher: effectFetcher(
                                input.signal,
                                options.fetcher ??
                                    createNetworkControlledFetcher({
                                        maxResponseBytes: THREADS_MAX_RESPONSE_BYTES,
                                    }),
                                input.assertActive
                            ),
                        })),
                refreshFetcher: () =>
                    effectFetcher(
                        input.signal,
                        options.fetcher ??
                            createNetworkControlledFetcher({
                                maxResponseBytes: THREADS_MAX_RESPONSE_BYTES,
                            }),
                        input.assertActive
                    ),
            }),
    }
}

interface ThreadsProviderSession {
    readonly issuedAt: number
    readonly userId: string
}

function parseThreadsProviderSession(value: string | null): ThreadsProviderSession | null {
    if (value === null) return null
    let parsed: unknown
    try {
        parsed = JSON.parse(value)
    } catch {
        return null
    }
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null
    const session = parsed as Record<string, unknown>
    if (session.version !== 1) return null
    const issuedAt = session.issuedAt
    if (typeof issuedAt !== 'number' || !Number.isSafeInteger(issuedAt) || issuedAt < 0) return null
    if (!isThreadsUserId(session.userId)) return null
    return { issuedAt, userId: session.userId }
}

async function executeThreadsPublication(input: {
    readonly input: BuiltInProviderExecutionInput
    readonly createPublisher: () => ThreadsPublisher
    readonly refreshFetcher: () => ThreadsFetcher
}): Promise<ExternalEffectOutcome> {
    const { input: execution, createPublisher, refreshFetcher } = input
    const target = execution.target

    if (
        target.profile.execution.kind !== 'built_in' ||
        target.profile.execution.contractId !== THREADS_PROVIDER ||
        target.profile.execution.revision !== THREADS_EXECUTION_CONTRACT_REVISION
    ) {
        return permanentFailure('The Threads execution contract is unavailable')
    }

    const destination = toThreadsDestination(target.destination)
    if (destination === null || destination.id !== target.externalAccountId) {
        return permanentFailure('The Threads publication destination is unavailable')
    }

    const text = readThreadsTextContent(target.content)
    const assetIds = readThreadsMediaAssetIds(target.content)
    if (assetIds === null || assetIds.length !== target.media.length) {
        return permanentFailure('The Threads execution media is invalid')
    }
    if (text === null && target.media.length === 0) {
        return permanentFailure('The Threads execution content is invalid')
    }
    for (const [index, pinned] of target.media.entries()) {
        if (readPinnedThreadsMedia(pinned, assetIds[index]!) === null) {
            return permanentFailure('The pinned Threads media is invalid or unavailable')
        }
    }

    if (target.credentialState !== 'active') {
        return permanentFailure('The Threads credential is unavailable')
    }

    let token:
        | {
              readonly ok: true
              readonly accessToken: string
              readonly markReconnectRequired: () => Promise<void>
          }
        | { readonly ok: false; readonly outcome: ExternalEffectOutcome }
    try {
        token = await execution.credentials.withPublisherCredentialRefresh(
            target.projectId,
            target.credentialId,
            async context => {
                if (!context) {
                    return {
                        ok: false,
                        outcome: permanentFailure('The Threads credential is unavailable'),
                    } as const
                }
                const resolved = await resolveThreadsAccessToken({
                    execution,
                    context,
                    refreshFetcher,
                })
                return resolved.ok
                    ? { ...resolved, markReconnectRequired: context.markReconnectRequired }
                    : resolved
            },
            execution.signal
        )
    } catch {
        return retryableFailure('The Threads credential could not be read; retry is safe')
    }
    if (!token.ok) return token.outcome

    const publisher = createPublisher()
    const run = {
        execution,
        publisher,
        accessToken: token.accessToken,
        markReconnectRequired: token.markReconnectRequired,
        userId: destination.id,
        text,
    }

    if (target.media.length === 0) {
        // A text container publishes immediately, so there is no intermediate
        // state worth checkpointing: a retry only recreates an unpublished
        // container, and a lost publish acknowledgement stays ambiguous.
        const created = await run.publisher.createContainer({
            userId: run.userId,
            accessToken: run.accessToken,
            mediaType: 'TEXT',
            text: text ?? '',
        })
        if (created.kind === 'failure') {
            if (created.outcome.code === 'unauthorized') await token.markReconnectRequired()
            return created.outcome
        }
        return publishThreadsContainer(run, created.value.containerId)
    }

    return publishThreadsMedia(run)
}

interface ThreadsContainerRun {
    readonly execution: BuiltInProviderExecutionInput
    readonly publisher: ThreadsPublisher
    readonly accessToken: string
    readonly markReconnectRequired: () => Promise<void>
    readonly userId: string
    readonly text: string | null
}

/**
 * Creates (or resumes) one media container and publishes it. The container
 * identity is checkpointed on the media delivery record before any status
 * read, so a retry after deferral or interruption resumes the same
 * container instead of creating a new one. Carousel children checkpoint
 * individually; the carousel parent checkpoints on the group delivery of
 * the first item.
 */
async function publishThreadsMedia(run: ThreadsContainerRun): Promise<ExternalEffectOutcome> {
    const { execution } = run
    const target = execution.target
    const carousel = target.media.length > 1
    const store = execution.providerMediaDeliveryStore
    if (carousel && !execution.providerMediaGroupDeliveryStore) {
        return permanentFailure('The Threads carousel checkpoint store is unavailable')
    }

    const childDeliveries: ProviderMediaDelivery[] = []
    for (const pinned of target.media) {
        const prepared = await ensureThreadsContainer({
            run,
            pinned,
            store,
            create: () => createThreadsItemContainer({ run, pinned, carousel }),
        })
        if (!prepared.ok) return prepared.outcome
        childDeliveries.push(prepared.delivery)
    }

    for (const [index, delivery] of childDeliveries.entries()) {
        const readiness = await containerReadiness(
            run,
            delivery,
            preparationBudget(target.media[index]!)
        )
        if (readiness !== null) return readiness
    }

    if (!carousel) {
        return publishThreadsContainer(run, childDeliveries[0]!.remoteMediaId!)
    }

    const parent = await ensureThreadsContainer({
        run,
        pinned: target.media[0]!,
        store: execution.providerMediaGroupDeliveryStore!,
        create: async () => {
            const created = await run.publisher.createContainer({
                userId: run.userId,
                accessToken: run.accessToken,
                mediaType: 'CAROUSEL',
                children: childDeliveries.map(delivery => delivery.remoteMediaId!),
                ...(run.text === null ? {} : { text: run.text }),
            })
            return created.kind === 'success'
                ? { ok: true, containerId: created.value.containerId }
                : { ok: false, outcome: created.outcome }
        },
    })
    if (!parent.ok) return parent.outcome

    const readiness = await containerReadiness(run, parent.delivery, carouselPreparationBudgetMs)
    if (readiness !== null) return readiness
    return publishThreadsContainer(run, parent.delivery.remoteMediaId!)
}

async function publishThreadsContainer(
    run: ThreadsContainerRun,
    containerId: string
): Promise<ExternalEffectOutcome> {
    let outcome: Awaited<ReturnType<ThreadsPublisher['publishContainer']>>
    try {
        outcome = await run.publisher.publishContainer({
            userId: run.userId,
            accessToken: run.accessToken,
            containerId,
        })
    } catch {
        return ambiguousFailure('The Threads post publication outcome is unknown')
    }
    if (outcome.type === 'permanent_failure' && outcome.code === 'unauthorized') {
        await run.markReconnectRequired()
    }
    return outcome.type === 'published'
        ? { type: 'published', externalId: outcome.externalId }
        : outcome
}

type ThreadsContainerCreation =
    | { readonly ok: true; readonly containerId: string }
    | {
          readonly ok: false
          readonly outcome:
              | ThreadsOperationFailure
              | Extract<
                    ExternalEffectOutcome,
                    { readonly type: 'permanent_failure' | 'retryable_failure' }
                >
      }

/**
 * Reserves the media delivery and creates its container exactly once. A
 * checkpointed container identity is reused across retries; only the
 * creation request itself is never replayed blindly, because an interrupted
 * creation may already have reached Threads.
 */
async function ensureThreadsContainer(input: {
    readonly run: ThreadsContainerRun
    readonly pinned: PublisherExecutionMedia
    readonly store: ProviderMediaDeliveryPort
    readonly create: () => Promise<ThreadsContainerCreation>
}): Promise<
    | { readonly ok: true; readonly delivery: ProviderMediaDelivery }
    | { readonly ok: false; readonly outcome: ExternalEffectOutcome }
> {
    const { run, store } = input
    const execution = run.execution
    const target = execution.target
    let delivery = await store.reserve({
        projectId: target.projectId,
        executionMediaId: input.pinned.id,
        publisherId: target.publisherId,
        providerId: THREADS_PROVIDER,
        at: execution.now,
    })
    if (delivery.state === 'ambiguous') {
        return {
            ok: false,
            outcome: ambiguousFailure(
                delivery.errorMessage ?? 'The Threads media delivery requires reconciliation'
            ),
        }
    }
    if (delivery.state === 'failed') {
        const retried = await store.retry({
            projectId: delivery.projectId,
            deliveryId: delivery.id,
            at: execution.now,
        })
        if (!retried) {
            return {
                ok: false,
                outcome: permanentFailure('The Threads media delivery disappeared'),
            }
        }
        delivery = retried
    }
    if (delivery.remoteMediaId === null) {
        if (delivery.state === 'uploading') {
            return {
                ok: false,
                outcome: ambiguousFailure(
                    'The interrupted Threads container preparation requires reconciliation'
                ),
            }
        }
        const started = await store.start({
            projectId: delivery.projectId,
            deliveryId: delivery.id,
            at: execution.now,
        })
        if (started?.state !== 'uploading') {
            return {
                ok: false,
                outcome: ambiguousFailure('The Threads media delivery could not be claimed'),
            }
        }
        delivery = started
        const created = await input.create()
        if (!created.ok) {
            const failureCode = 'code' in created.outcome ? created.outcome.code : undefined
            if (
                created.outcome.type === 'permanent_failure' &&
                (failureCode === 'unauthorized' || failureCode === 'forbidden')
            ) {
                await run.markReconnectRequired()
            }
            const failed = await store.fail({
                projectId: delivery.projectId,
                deliveryId: delivery.id,
                errorCode:
                    created.outcome.type === 'ambiguous' ? 'unknown_result' : 'container_rejected',
                errorMessage: created.outcome.errorMessage,
                ambiguous: created.outcome.type === 'ambiguous',
                at: execution.now,
            })
            return {
                ok: false,
                outcome:
                    failed === null
                        ? ambiguousFailure(
                              'The Threads media delivery state could not be persisted'
                          )
                        : created.outcome,
            }
        }
        const checkpoint = await store.recordRemoteMediaId({
            projectId: delivery.projectId,
            deliveryId: delivery.id,
            remoteMediaId: created.containerId,
            at: execution.now,
        })
        if (checkpoint?.remoteMediaId !== created.containerId) {
            return {
                ok: false,
                outcome: ambiguousFailure('The Threads container identity could not be persisted'),
            }
        }
        delivery = checkpoint
    }
    if (delivery.state === 'uploading') {
        const completed = await store.complete({
            projectId: delivery.projectId,
            deliveryId: delivery.id,
            remoteMediaId: delivery.remoteMediaId!,
            at: execution.now,
        })
        if (completed?.state !== 'uploaded') {
            return {
                ok: false,
                outcome: ambiguousFailure('The Threads media delivery could not be completed'),
            }
        }
        delivery = completed
    }
    return { ok: true, delivery }
}

/**
 * Reads one container status. The preparation budget is checked before the
 * read, never after it, and is anchored at the delivery record so retries
 * cannot extend the window. A still-preparing container defers the
 * execution; the checkpointed identity is resumed on the next attempt.
 */
async function containerReadiness(
    run: ThreadsContainerRun,
    delivery: ProviderMediaDelivery,
    budgetMs: number
): Promise<ExternalEffectOutcome | null> {
    const execution = run.execution
    const containerId = delivery.remoteMediaId
    if (containerId === null) {
        return ambiguousFailure('The Threads media delivery has no container identity')
    }
    const preparationStartedAt = delivery.lastAttemptAt ?? delivery.createdAt
    if (execution.now - preparationStartedAt >= budgetMs) {
        return permanentFailure(
            'The Threads container did not finish preparing within the supported window'
        )
    }
    const status = await run.publisher.readContainerStatus({
        accessToken: run.accessToken,
        containerId,
    })
    if (status.kind === 'failure') {
        if (status.outcome.code === 'unauthorized') await run.markReconnectRequired()
        return status.outcome
    }
    if (status.value.status === 'in_progress') {
        return {
            type: 'deferred',
            effectOccurred: false,
            errorMessage: 'The Threads media container is still preparing',
            resumeAfterMs: containerPreparationResumeMs,
        }
    }
    if (status.value.status === 'error') {
        return permanentFailure('The Threads container failed to prepare')
    }
    if (status.value.status === 'expired') {
        return permanentFailure('The Threads container expired before publication')
    }
    return null
}

function preparationBudget(pinned: PublisherExecutionMedia): number {
    return pinned.family === 'video' ? videoPreparationBudgetMs : imagePreparationBudgetMs
}

/**
 * Creates one item container from the pinned representation. The media is
 * verified by bytes and addressed by the signed public URL minted for it;
 * no user-provided media address is ever sent.
 */
async function createThreadsItemContainer(input: {
    readonly run: ThreadsContainerRun
    readonly pinned: PublisherExecutionMedia
    readonly carousel: boolean
}): Promise<ThreadsContainerCreation> {
    const { run, pinned } = input
    const resolved = await resolveThreadsMediaUrl(run.execution, pinned)
    if ('outcome' in resolved) return { ok: false, outcome: resolved.outcome }
    const item = resolved.value
    const created = await run.publisher.createContainer({
        userId: run.userId,
        accessToken: run.accessToken,
        mediaType: item.kind === 'image' ? 'IMAGE' : 'VIDEO',
        ...(item.kind === 'image' ? { imageUrl: item.url } : { videoUrl: item.url }),
        ...(item.altText === undefined ? {} : { altText: item.altText }),
        ...(input.carousel ? {} : run.text === null ? {} : { text: run.text }),
        ...(input.carousel ? { isCarouselItem: true } : {}),
    })
    return created.kind === 'success'
        ? { ok: true, containerId: created.value.containerId }
        : { ok: false, outcome: created.outcome }
}

/**
 * Renews a long-lived Threads token once it is old enough. The refresh
 * endpoint needs no client secret, so a directly connected token renews
 * like an OAuth-issued one. A token with a known past deadline is never
 * used; a transient refresh failure falls back to a still-valid token when
 * the deadline is unknown or in the future.
 */
async function resolveThreadsAccessToken(input: {
    readonly execution: BuiltInProviderExecutionInput
    readonly context: PublisherCredentialRefreshContext
    readonly refreshFetcher: () => ThreadsFetcher
}): Promise<
    | { readonly ok: true; readonly accessToken: string }
    | { readonly ok: false; readonly outcome: ExternalEffectOutcome }
> {
    const { context } = input
    const expiresAt = context.credential.expiresAt
    if (expiresAt !== null && expiresAt <= context.now()) {
        await context.markReconnectRequired()
        return {
            ok: false,
            outcome: permanentFailure('The Threads connection expired; reconnect the account'),
        }
    }
    let accessToken: string
    try {
        accessToken = normalizeThreadsAccessToken(context.secrets.accessToken)
    } catch {
        return {
            ok: false,
            outcome: permanentFailure('The Threads access token is unavailable'),
        }
    }
    const session = parseThreadsProviderSession(context.secrets.providerSession)
    if (session === null) return { ok: true, accessToken }
    if (context.now() - session.issuedAt < minimumRefreshAgeMs) {
        return { ok: true, accessToken }
    }

    let refreshed: Awaited<ReturnType<typeof refreshThreadsAccessToken>>
    try {
        refreshed = await refreshThreadsAccessToken(
            { accessToken },
            { fetcher: input.refreshFetcher(), now: context.now }
        )
    } catch (error) {
        const code = error instanceof ThreadsOAuthError ? error.code : null
        if (code === 'unauthorized' || code === 'token_invalid') {
            if (!input.execution.signal?.aborted) await context.markReconnectRequired()
            return {
                ok: false,
                outcome: permanentFailure(
                    'The Threads connection is no longer valid; reconnect the account'
                ),
            }
        }
        // The stored token may still be valid; publish with it and let the
        // provider answer. A known near deadline retries instead.
        if (expiresAt !== null && expiresAt - context.now() <= minimumRefreshAgeMs) {
            return {
                ok: false,
                outcome: retryableFailure(
                    'The Threads credential could not be refreshed; retry is safe'
                ),
            }
        }
        return { ok: true, accessToken }
    }

    const replaced = await context.replaceTokens({
        accessToken: refreshed.accessToken,
        refreshToken: null,
        providerSession: JSON.stringify({
            version: 1,
            issuedAt: context.now(),
            userId: session.userId,
        }),
        expiresAt: refreshed.expiresAt,
    })
    if (replaced.kind !== 'updated') {
        return {
            ok: false,
            outcome: retryableFailure(
                'The refreshed Threads credential could not be persisted; retry is safe'
            ),
        }
    }
    return { ok: true, accessToken: refreshed.accessToken }
}

async function resolveThreadsMediaUrl(
    execution: BuiltInProviderExecutionInput,
    pinned: PublisherExecutionMedia
): Promise<
    | { readonly value: ThreadsMediaInput }
    | {
          readonly outcome: Extract<
              ExternalEffectOutcome,
              { readonly type: 'permanent_failure' | 'retryable_failure' }
          >
      }
> {
    const target = execution.target
    if (!execution.media) {
        return { outcome: permanentFailure('The Threads media service is unavailable') }
    }
    let verified: boolean
    try {
        verified = await verifyPinnedMediaContent(execution.media, target.projectId, pinned)
    } catch {
        return {
            outcome: retryableFailure('The pinned Threads media could not be read; retry is safe'),
        }
    }
    if (!verified) {
        return {
            outcome: permanentFailure('The pinned Threads media changed or is unavailable'),
        }
    }
    if (!execution.resolveMediaUrl) {
        return {
            outcome: permanentFailure(
                'Threads media publishing requires signed public media delivery'
            ),
        }
    }
    let url: string | null
    try {
        url = await execution.resolveMediaUrl(pinned, { projectId: target.projectId })
    } catch {
        return {
            outcome: retryableFailure('The Threads media URL could not be prepared; retry is safe'),
        }
    }
    if (url === null) {
        return { outcome: permanentFailure('The Threads media URL is unavailable') }
    }
    if (!isThreadsMediaUrl(url)) {
        return {
            outcome: permanentFailure('The Threads media URL is not a public HTTPS address'),
        }
    }
    const kind = pinned.family === 'video' ? 'video' : 'image'
    return {
        value: {
            kind,
            url,
            ...(pinned.accessibilityText === null ? {} : { altText: pinned.accessibilityText }),
        },
    }
}

function readPinnedThreadsMedia(
    pinned: PublisherExecutionMedia,
    referenceAssetId: string
): ThreadsMediaInput | null {
    if (pinned.assetId !== referenceAssetId) return null
    if (pinned.byteSize <= 0) return null
    if (pinned.family === 'image') {
        if (pinned.contentType !== 'image/jpeg' && pinned.contentType !== 'image/png') return null
        if (pinned.byteSize > THREADS_MAX_IMAGE_BYTES) return null
    } else if (pinned.family === 'video') {
        if (pinned.contentType !== 'video/mp4' && pinned.contentType !== 'video/quicktime')
            return null
        if (pinned.byteSize > THREADS_MAX_VIDEO_BYTES) return null
    } else {
        return null
    }
    const accessibilityText = pinned.accessibilityText
    if (
        accessibilityText !== null &&
        Array.from(accessibilityText).length > THREADS_MAX_ALT_TEXT_LENGTH
    ) {
        return null
    }
    return {
        kind: pinned.family === 'video' ? 'video' : 'image',
        url: '',
        ...(accessibilityText === null ? {} : { altText: accessibilityText }),
    }
}

function toThreadsDestination(
    value: BuiltInProviderExecutionInput['target']['destination']
): { readonly type: 'account'; readonly id: string } | null {
    if (value === null || value.type !== 'account') return null
    const id = value.id.trim()
    if (!isThreadsUserId(id)) return null
    return { type: 'account', id }
}
