import {
    createExponentialRetryPolicy,
    NextEventScheduler,
    processNextWorkflowEvent,
    trackTargetContent,
    type ExternalEffectOutcome,
    type Job,
    type RetryPolicy,
    type SchedulerTimers,
} from '@postdot/core'
import {
    CUSTOM_HTTP_PUBLISHER_KIND,
    createCustomHttpTransport,
    type CustomHttpMediaDescriptor,
    type CustomHttpTransport,
} from '@postdot/custom-http'
import { createConnectionHealthStore, createPublicationThreadStore } from '@postdot/db'
import {
    createWorkflowStore,
    createPublicationRemoteEditStore,
    createPublicationRemotePinStore,
    createProviderMediaDeliveryStore,
    createProviderMediaGroupDeliveryStore,
    type createPublisherCredentialStore,
    type createPublisherStore,
    type DatabaseHandle,
    type ReadConfirmedPublicationReceipt,
    type MediaAssetStore,
    type PublicationGifStore,
    type PublicationFailedEvent,
    type PublisherExecutionTarget,
} from '@postdot/db'

import { withWorkSpan } from '../../telemetry-instrumentation'
import { createGifDownloader, type GifDownloader } from '../gif/download'
import { resolvePublishGif } from '../gif/publish'
import { ambiguousFailure, permanentFailure, retryableFailure } from './outcomes'
import { cancelMediaStream, verifyPinnedMediaContent } from './providers/media-integrity'
import type { BuiltInProviderRegistry, ProviderGifInput } from './providers/registry'
import { recordPublicationHealth } from './publication-health'
import { workflowRecoveryDelay } from './recovery'

const defaultLeaseDuration = 5 * 60_000
const defaultRetryPolicy = createExponentialRetryPolicy({
    maxAttempts: 3,
    initialDelay: 60_000,
    maximumDelay: 60 * 60_000,
})

export interface PublicationWorkerRunObservation {
    readonly outcome: 'success' | 'failure'
    readonly durationSeconds: number
}

export interface PublicationWorkerOptions {
    readonly replies?: {
        getNextEventAt(): Promise<number | null>
        processDueEvent(projectId: string): Promise<boolean>
    }
    readonly firstComments?: {
        getNextEventAt(): Promise<number | null>
        processDueEvent(projectId: string): Promise<boolean>
    }
    readonly readConfirmedReceipt?: ReadConfirmedPublicationReceipt
    readonly database: DatabaseHandle
    readonly publisherStore: ReturnType<typeof createPublisherStore>
    readonly publisherCredentialStore: ReturnType<typeof createPublisherCredentialStore>
    readonly media?: MediaAssetStore
    readonly customHttpTransport?: CustomHttpTransport
    readonly resolveCustomHttpMediaUrl?: (
        media: CustomHttpMediaDescriptor,
        context: { readonly projectId: string }
    ) => string | null | Promise<string | null>
    readonly resolveBuiltInMediaUrl?: (
        media: PublisherExecutionTarget['media'][number],
        context: { readonly projectId: string }
    ) => string | null | Promise<string | null>
    readonly builtInProviderRegistry: BuiltInProviderRegistry
    readonly now?: () => number
    readonly effectTimeoutMs?: number
    readonly leaseDuration?: number
    readonly retryPolicy?: RetryPolicy
    readonly timers?: SchedulerTimers
    readonly createClaimToken?: () => string
    readonly providerMediaDeliveryStore?: ReturnType<typeof createProviderMediaDeliveryStore>
    /** The GIF each publication carries, pinned when it was scheduled. */
    readonly publicationGifStore?: PublicationGifStore
    /** Downloads a provider GIF at publish time. Replaced in tests. */
    readonly gifDownloader?: GifDownloader
    readonly onError?: (error: unknown) => void
    readonly onRunCompleted?: (observation: PublicationWorkerRunObservation) => void
    /** Notified (best-effort) when a publication settles as failed; see the workflow store. */
    readonly onPublicationFailed?: (event: PublicationFailedEvent) => void | Promise<void>
    /**
     * Demo mode (Track B): when this returns a receipt, the publication is
     * settled locally as published and no external network is contacted.
     * Returning `null` keeps the real dispatch path.
     */
    readonly simulatePublication?: (input: {
        readonly projectId: string
        readonly publicationId: string
    }) => Promise<{ readonly externalId: string; readonly externalUrl: string } | null>
}

export interface PublicationWorker {
    readonly scheduler: NextEventScheduler
    processDueEvents(now: number): Promise<void>
    start(): Promise<void>
    stop(): Promise<void>
    replan(): Promise<void>
}

export function createPublicationWorker(options: PublicationWorkerOptions): PublicationWorker {
    const now = options.now ?? Date.now
    const workflowStore = createWorkflowStore(options.database, {
        readConfirmedReceipt: options.readConfirmedReceipt,
        // The policy travels with the provider adapter so no composition can forget it.
        omitExternalReceiptInAudit: provider =>
            provider !== null &&
            (options.builtInProviderRegistry.omitsExternalReceiptInAudit?.(provider) ?? false),
        publicMediaUrlAvailable:
            options.resolveBuiltInMediaUrl !== undefined ||
            options.resolveCustomHttpMediaUrl !== undefined,
        ...(options.onPublicationFailed === undefined
            ? {}
            : { onPublicationFailed: options.onPublicationFailed }),
    })
    const remoteEdits = createPublicationRemoteEditStore(options.database)
    const remotePins = createPublicationRemotePinStore(options.database)
    const threadStore = createPublicationThreadStore(options.database)
    const connectionHealthStore = createConnectionHealthStore(options.database, { now })
    const publisherStore = options.publisherStore
    const providerMediaGroupDeliveryStore = createProviderMediaGroupDeliveryStore(
        options.database,
        { now }
    )
    const providerMediaDeliveryStore =
        options.providerMediaDeliveryStore ??
        createProviderMediaDeliveryStore(options.database, { now })
    const customHttpTransport = options.customHttpTransport ?? createCustomHttpTransport()
    const gifDownloader = options.gifDownloader ?? createGifDownloader()
    const leaseDuration = options.leaseDuration ?? defaultLeaseDuration
    const retryPolicy = options.retryPolicy ?? defaultRetryPolicy
    const createClaimToken = options.createClaimToken ?? (() => crypto.randomUUID())

    const processDueEvents = async (at: number) => {
        const startedAt = performance.now()
        let outcome: PublicationWorkerRunObservation['outcome'] = 'success'

        try {
            await processDueEventsWithoutObservation(at)
        } catch (error) {
            outcome = 'failure'
            throw error
        } finally {
            options.onRunCompleted?.({
                outcome,
                durationSeconds: (performance.now() - startedAt) / 1_000,
            })
        }
    }

    let stopping = false
    let activeBatch: Promise<void> | null = null
    let wake: (() => void) | undefined
    let refreshAdmission: (() => void) | undefined
    let lastProject: string | undefined
    const lastFamily = new Map<string, string>()
    const processDueEventsWithoutObservation = (at: number): Promise<void> => {
        if (activeBatch) return activeBatch
        if (stopping) return Promise.resolve()
        const run = async () => {
            const processingNow = () => Math.max(at, now())
            await remoteEdits.recover(processingNow())
            await remotePins.recover(processingNow())
            const active = new Map<string, Promise<void>>()
            const idleCandidates = new Set<string>()
            refreshAdmission = () => {
                idleCandidates.clear()
                wake?.()
            }
            let failure: unknown
            let failed = false
            try {
                while (!stopping && !failed) {
                    const projects = await workflowStore.listProjectIds()
                    for (const projectId of lastFamily.keys()) {
                        if (!projects.includes(projectId)) lastFamily.delete(projectId)
                    }
                    const previous = lastProject === undefined ? -1 : projects.indexOf(lastProject)
                    const orderedProjects = [
                        ...projects.slice(previous + 1),
                        ...projects.slice(0, previous + 1),
                    ]
                    const ordered = orderedProjects.flatMap(projectId => {
                        const families = [
                            'publication',
                            'manual-due',
                            ...(options.replies ? ['reply'] : []),
                            ...(options.firstComments ? ['first-comment'] : []),
                        ]
                        const previousFamily = families.indexOf(lastFamily.get(projectId) ?? '')
                        return [
                            ...families.slice(previousFamily + 1),
                            ...families.slice(0, previousFamily + 1),
                        ].map(kind => ({ projectId, kind }))
                    })
                    for (const candidate of ordered) {
                        if (active.size >= 2 || stopping || failed) break
                        const key = `${candidate.projectId}:${candidate.kind}`
                        if (active.has(candidate.projectId) || idleCandidates.has(key)) continue
                        lastProject = candidate.projectId
                        lastFamily.set(candidate.projectId, candidate.kind)
                        let processed = false
                        const task = (async () => {
                            if (candidate.kind === 'manual-due') {
                                const recorded = await workflowStore.recordDueManualPublications({
                                    projectId: candidate.projectId,
                                    now: processingNow(),
                                })
                                processed = recorded > 0
                                return
                            }
                            if (candidate.kind === 'reply') {
                                processed = await options.replies!.processDueEvent(
                                    candidate.projectId
                                )
                                return
                            }
                            if (candidate.kind === 'first-comment') {
                                processed = await options.firstComments!.processDueEvent(
                                    candidate.projectId
                                )
                                return
                            }
                            const actorId = await workflowStore.ensureSystemActor(
                                candidate.projectId,
                                processingNow()
                            )
                            if (!actorId) return
                            const result = await processNextWorkflowEvent({
                                store: workflowStore,
                                actorId,
                                leaseDuration,
                                activeEffectPolicy: {
                                    renewalIntervalMs: Math.max(
                                        1,
                                        Math.min(30_000, Math.floor(leaseDuration / 3))
                                    ),
                                    timeoutMs: options.effectTimeoutMs ?? 15 * 60_000,
                                },
                                retryPolicy,
                                createClaimToken,
                                performExternalEffect: (job, context) =>
                                    withWorkSpan('postdot.publication.deliver', {}, () =>
                                        performExternalEffect({
                                            job,
                                            signal: context.signal,
                                            assertActive: context.assertActive,
                                            builtInProviderRegistry:
                                                options.builtInProviderRegistry,
                                            providerMediaDeliveryStore,
                                            providerMediaGroupDeliveryStore,
                                            publicationGifStore: options.publicationGifStore,
                                            gifDownloader,
                                            threadStore,
                                            connectionHealthStore,
                                            publisherStore,
                                            simulatePublication: options.simulatePublication,
                                            publisherCredentialStore:
                                                options.publisherCredentialStore,
                                            media: options.media,
                                            resolveBuiltInMediaUrl: options.resolveBuiltInMediaUrl,
                                            customHttpTransport,
                                            resolveCustomHttpMediaUrl:
                                                options.resolveCustomHttpMediaUrl,
                                            now: processingNow(),
                                        })
                                    ),
                                now: processingNow,
                            })
                            processed = result.jobId !== null
                        })()
                            .catch(error => {
                                failed = true
                                failure = error
                            })
                            .finally(() => {
                                if (processed) {
                                    idleCandidates.clear()
                                } else idleCandidates.add(key)
                                active.delete(candidate.projectId)
                                wake?.()
                            })
                        active.set(candidate.projectId, task)
                    }
                    if (failed || stopping) break
                    if (active.size === 0) break
                    await new Promise<void>(resolve => {
                        const timer = setTimeout(() => {
                            idleCandidates.clear()
                            resolve()
                        }, 1_000)
                        wake = () => {
                            clearTimeout(timer)
                            resolve()
                        }
                    })
                    wake = undefined
                    // Empty claims and immediate local failures must not starve lease timers,
                    // incoming requests or stop signals through an endless microtask chain.
                    await new Promise<void>(resolve => setTimeout(resolve, 0))
                }
            } finally {
                refreshAdmission = undefined
                await Promise.all(active.values())
            }
            if (failed) throw failure
        }
        activeBatch = run().finally(() => {
            activeBatch = null
        })
        return activeBatch
    }

    const scheduler = new NextEventScheduler({
        getNextEventAt: async () => {
            const times = [
                await workflowStore.getNextEventAt(),
                await remoteEdits.nextExpiry(),
                await remotePins.nextExpiry(),
                await workflowStore.getNextDueManualPublicationAt(),
                (await options.replies?.getNextEventAt()) ?? null,
                (await options.firstComments?.getNextEventAt()) ?? null,
            ].filter((at): at is number => at !== null)
            return times.length ? Math.min(...times) : null
        },
        processDueEvents,
        retryDelay: (error, failures) =>
            workflowRecoveryDelay(options.database.sql.dialect, error, failures),
        onError: options.onError ?? defaultWorkerErrorHandler,
        clock: { now },
        timers: options.timers,
    })

    return {
        scheduler,
        processDueEvents,
        async start() {
            // Startup supervision retries after a partial failure; a scheduler
            // that already started must not be started again.
            if (scheduler.state === 'idle') await scheduler.start()
        },
        async stop() {
            stopping = true
            wake?.()
            await scheduler.stop()
            await activeBatch
        },
        async replan() {
            if (activeBatch) refreshAdmission?.()
            if (scheduler.state === 'started') await scheduler.replan()
        },
    }
}

async function performExternalEffect(input: {
    readonly job: Job
    readonly threadStore: ReturnType<typeof createPublicationThreadStore>
    readonly connectionHealthStore: ReturnType<typeof createConnectionHealthStore>
    readonly signal: AbortSignal
    readonly assertActive: () => Promise<void>
    readonly builtInProviderRegistry: BuiltInProviderRegistry
    readonly providerMediaGroupDeliveryStore: ReturnType<
        typeof createProviderMediaGroupDeliveryStore
    >
    readonly providerMediaDeliveryStore: ReturnType<typeof createProviderMediaDeliveryStore>
    readonly publicationGifStore?: PublicationGifStore
    readonly gifDownloader?: GifDownloader
    readonly publisherStore: ReturnType<typeof createPublisherStore>
    readonly publisherCredentialStore: ReturnType<typeof createPublisherCredentialStore>
    readonly media?: MediaAssetStore
    readonly resolveBuiltInMediaUrl?: (
        media: PublisherExecutionTarget['media'][number],
        context: { readonly projectId: string }
    ) => string | null | Promise<string | null>
    readonly customHttpTransport: CustomHttpTransport
    readonly simulatePublication?: PublicationWorkerOptions['simulatePublication']
    readonly resolveCustomHttpMediaUrl?: (
        media: CustomHttpMediaDescriptor,
        context: { readonly projectId: string }
    ) => string | null | Promise<string | null>
    readonly now: number
}): Promise<ExternalEffectOutcome> {
    const { job, builtInProviderRegistry, providerMediaDeliveryStore, publisherStore } = input
    if (job.claimToken === null) {
        return permanentFailure('The claimed publication has no execution fence')
    }

    // Demo simulation runs before execution-target resolution: demo channels
    // intentionally have no publisher connections or credentials, and no
    // external network is contacted for them.
    if (input.simulatePublication !== undefined) {
        const simulated = await input.simulatePublication({
            projectId: job.projectId,
            publicationId: job.publicationId,
        })
        if (simulated !== null) {
            return {
                type: 'published',
                externalId: simulated.externalId,
                externalUrl: simulated.externalUrl,
            }
        }
    }

    const target = await publisherStore.getPublisherExecutionTarget(job.id, job.claimToken)
    if (target === null) {
        return permanentFailure('The publisher execution context is unavailable')
    }

    // Link tracking uses the params frozen with the pinned target revision
    // at review/scheduling time. Dispatch never reads live marketing
    // state: a campaign rename, a mode toggle or an opt-out change after
    // approval cannot rewrite the approved payload, and every retry
    // recomposes the identical tracked form from the pinned clean content
    // (existing utm_* parameters always win).
    const dispatchTarget =
        target.utmParams == null
            ? target
            : {
                  ...target,
                  content: trackTargetContent(target.content, target.utmParams, target.profile),
              }

    // Publication outcomes feed connection health as best-effort observation (see
    // publication-health.ts): the credential is read before and after the effect, and a
    // failed read or write never changes the outcome being returned.
    const captureCredential = async () =>
        input.publisherCredentialStore
            .getPublisherCredentialSnapshot(target.projectId, target.credentialId)
            .catch(() => null)
    const recordHealth = async (
        outcome: ExternalEffectOutcome,
        credentialBefore: Awaited<ReturnType<typeof captureCredential>>
    ) => {
        await recordPublicationHealth({
            store: input.connectionHealthStore,
            credentialId: target.credentialId,
            at: input.connectionHealthStore.now(),
            outcome,
            credentialBefore,
            credentialAfter: await captureCredential(),
        })
    }

    if (
        await input.threadStore.hasPriorEffects(
            target.projectId,
            target.publicationId,
            target.executionRevisionId
        )
    )
        return ambiguousFailure(
            'An earlier thread execution has public or uncertain messages; review it before publishing again'
        )

    if (target.kind === CUSTOM_HTTP_PUBLISHER_KIND) {
        if (target.providerId !== CUSTOM_HTTP_PUBLISHER_KIND) {
            return permanentFailure('The custom HTTP publisher credential is invalid')
        }
        const credentialBefore = await captureCredential()
        const outcome = await performCustomHttpEffect(input, dispatchTarget)
        await recordHealth(outcome, credentialBefore)
        return outcome
    }

    const adapter = builtInProviderRegistry.resolve({
        providerId: target.providerId,
        kind: target.kind,
        execution: target.profile.execution,
    })
    if (adapter === null) {
        return permanentFailure(`No publisher adapter is registered for ${target.providerId}`)
    }

    await input.assertActive()
    // The GIF is fetched here, inside the claimed effect: the download and the upload are fenced
    // by the same claim as the post, and a crash cannot leave a file behind because none is
    // written. A channel that got the link needs no download at all.
    //
    // An omission is only buffered here: writing it before the outcome is
    // known would make a transient download failure permanent, and the
    // retry would publish without the GIF without ever trying again. It is
    // recorded below only when this attempt actually publishes.
    let pendingGifOmission: 'reupload_failed' | 'attachment_conflict' | null = null
    const gif: ProviderGifInput | undefined = await resolvePublishGif({
        pinned:
            input.publicationGifStore === undefined
                ? null
                : await input.publicationGifStore.get(target.publicationId),
        ...(input.gifDownloader === undefined ? {} : { downloader: input.gifDownloader }),
        ...(input.publicationGifStore === undefined
            ? {}
            : {
                  store: {
                      setDelivery: async (
                          _publicationId: string,
                          _delivery: 'omitted',
                          omittedReason?: 'reupload_failed' | 'attachment_conflict' | null
                      ) => {
                          pendingGifOmission = omittedReason ?? null
                      },
                  },
              }),
        signal: input.signal,
    })
    const credentialBefore = await captureCredential()
    const outcome = await adapter.execute({
        claimToken: job.claimToken,
        signal: input.signal,
        assertActive: input.assertActive,
        target: dispatchTarget,
        ...(gif === undefined ? {} : { gif }),
        ...(input.publicationGifStore === undefined
            ? {}
            : {
                  reportGifOmission: async (reason: 'reupload_failed' | 'attachment_conflict') => {
                      await input.assertActive()
                      pendingGifOmission = reason
                  },
              }),
        now: input.now,
        credentials: {
            withPublisherCredentialRefresh: (projectId, credentialId, operation, signal) =>
                input.publisherCredentialStore.withPublisherCredentialRefresh(
                    projectId,
                    credentialId,
                    async context => {
                        await input.assertActive()
                        return operation(
                            context === null
                                ? null
                                : {
                                      ...context,
                                      replaceTokens: async value => {
                                          await input.assertActive()
                                          return context.replaceTokens(value)
                                      },
                                      markReconnectRequired: async () => {
                                          await input.assertActive()
                                          return context.markReconnectRequired()
                                      },
                                  }
                        )
                    },
                    signal
                ),
            getPublisherCredential: async (projectId, credentialId) => {
                await input.assertActive()
                return input.publisherCredentialStore.getPublisherCredential(
                    projectId,
                    credentialId
                )
            },
            resolvePublisherCredentialSecrets: async (projectId, credentialId) => {
                await input.assertActive()
                return input.publisherCredentialStore.resolvePublisherCredentialSecrets(
                    projectId,
                    credentialId
                )
            },
            replacePublisherCredentialTokens: async value => {
                await input.assertActive()
                return input.publisherCredentialStore.replacePublisherCredentialTokens(value)
            },
            markPublisherCredentialReconnectRequired: async (projectId, credentialId) => {
                await input.assertActive()
                await input.publisherCredentialStore.markPublisherCredentialReconnectRequired(
                    projectId,
                    credentialId
                )
            },
        },
        media: input.media,
        resolveMediaUrl:
            input.resolveBuiltInMediaUrl === undefined
                ? undefined
                : (media, context) => input.resolveBuiltInMediaUrl!(media, context),
        threadStore: {
            hasPriorEffects: (...args) => input.threadStore.hasPriorEffects(...args),
            listPublication: (...args) => input.threadStore.listPublication(...args),
            reserve: async value => {
                await input.assertActive()
                return input.threadStore.reserve(value)
            },
            start: async value => {
                await input.assertActive()
                return input.threadStore.start(value)
            },
            settle: async value => {
                await input.assertActive()
                return input.threadStore.settle(value)
            },
        },
        providerMediaGroupDeliveryStore: fenceMediaDeliveries(
            input.providerMediaGroupDeliveryStore,
            input.assertActive
        ),
        providerMediaDeliveryStore: fenceMediaDeliveries(
            providerMediaDeliveryStore,
            input.assertActive
        ),
    })
    if (outcome.type === 'published' && pendingGifOmission !== null && input.publicationGifStore) {
        try {
            await input.assertActive()
            await input.publicationGifStore.setDelivery(
                target.publicationId,
                'omitted',
                pendingGifOmission
            )
        } catch {
            // The post is published and that receipt is the load-bearing
            // fact; losing the omission reason must not turn a known
            // publish into an uncertain one. Nothing is sent again either
            // way, because the delivery row still says reupload only until
            // the job settles as published and never runs again.
        }
    }
    await recordHealth(outcome, credentialBefore)
    return outcome
}

async function performCustomHttpEffect(
    input: Parameters<typeof performExternalEffect>[0],
    target: PublisherExecutionTarget
): Promise<ExternalEffectOutcome> {
    if (target.profile.execution.kind !== 'declarative_http') {
        return permanentFailure('The custom HTTP channel profile is not executable')
    }
    if (target.endpointUrl === null || target.authentication === null) {
        return permanentFailure('The custom HTTP connection is incomplete')
    }

    const secrets = await input.publisherCredentialStore.resolvePublisherCredentialSecrets(
        target.projectId,
        target.credentialId
    )
    if (secrets === null || secrets.accessToken.trim().length === 0) {
        return permanentFailure('The custom HTTP connection secret is unavailable')
    }

    const mediaReader =
        input.media === undefined
            ? undefined
            : {
                  open: async (media: CustomHttpMediaDescriptor) => {
                      const opened = await input.media!.openRepresentationContent(
                          target.projectId,
                          media.assetId,
                          media.representationId
                      )
                      if (
                          opened === null ||
                          opened.representation.storeId !== media.storeId ||
                          opened.representation.objectKey !== media.objectKey ||
                          opened.size !== media.byteSize ||
                          opened.contentType !== media.contentType ||
                          opened.sha256 !== media.sha256
                      ) {
                          await cancelMediaStream(opened)
                          return null
                      }
                      return {
                          size: opened.size,
                          contentType: opened.contentType,
                          sha256: opened.sha256,
                          stream: opened.stream,
                      }
                  },
              }

    if (target.profile.execution.request?.body?.kind === 'multipart') {
        if (input.media === undefined && target.media.length > 0) {
            return permanentFailure('Media lifecycle service is required for custom HTTP media')
        }
        for (const media of target.media) {
            let verified: boolean
            try {
                verified = await verifyPinnedMediaContent(input.media!, target.projectId, media)
            } catch {
                return retryableFailure(
                    'The pinned custom HTTP media representation could not be read; retry is safe'
                )
            }
            if (!verified) {
                return permanentFailure(
                    'The pinned custom HTTP media representation is unavailable or changed'
                )
            }
        }
    }

    await input.assertActive()
    return input.customHttpTransport.deliver({
        signal: input.signal,
        execution: target.profile.execution,
        content: target.content,
        context: {
            deliveryId: target.jobId,
            jobId: target.jobId,
            projectId: target.projectId,
            publicationId: target.publicationId,
            channelId: target.channelId,
            channelName: target.channelName,
            scheduledAt: target.scheduledAt,
            attempt: target.attempt,
            externalAccountId: target.externalAccountId,
            deliveredAt: input.now,
        },
        media: target.media,
        connection: {
            endpointUrl: target.endpointUrl,
            authentication: target.authentication,
            secret: secrets.accessToken,
        },
        mediaReader,
        resolveMediaUrl:
            input.resolveCustomHttpMediaUrl === undefined
                ? undefined
                : (media, context) => input.resolveCustomHttpMediaUrl!(media, context),
    })
}

function defaultWorkerErrorHandler(error: unknown): void {
    console.error('[postdot-worker] scheduler failed', error)
}

export type { PublisherExecutionTarget }

function fenceMediaDeliveries(
    store: ReturnType<typeof createProviderMediaDeliveryStore>,
    assertActive: () => Promise<void>
) {
    return {
        reserve: async (value: Parameters<typeof store.reserve>[0]) => {
            await assertActive()
            return store.reserve(value)
        },
        start: async (value: Parameters<typeof store.start>[0]) => {
            await assertActive()
            return store.start(value)
        },
        recordRemoteMediaId: async (value: Parameters<typeof store.recordRemoteMediaId>[0]) => {
            await assertActive()
            return store.recordRemoteMediaId(value)
        },
        complete: async (value: Parameters<typeof store.complete>[0]) => {
            await assertActive()
            return store.complete(value)
        },
        fail: async (value: Parameters<typeof store.fail>[0]) => {
            await assertActive()
            return store.fail(value)
        },
        retry: async (value: Parameters<typeof store.retry>[0]) => {
            await assertActive()
            return store.retry(value)
        },
    }
}
