import type { ReadConfirmedPublicationReceipt } from '@postdot/db'
import { createYouTubeUploadClient } from '@postdot/youtube'

import type { PublisherRuntime } from '../../modules/publishers/runtime'
import type { PostPublishCheck } from '../../modules/workflow/post-publish-checks'
import { resolveYouTubeAccessToken } from './credential-access'

const retryDelayMs = 30_000
const processingWindowMs = 48 * 60 * 60 * 1000

type YouTubeProcessingRuntime = Pick<
    PublisherRuntime,
    'youtubeUploadCheckpoints' | 'resolveYouTubeApplication' | 'credentialStore'
>

/**
 * Tracks YouTube server-side processing independently of publication delivery.
 * Updating processing state never alters a published publication's status or receipt.
 */
export function createYouTubeProcessingTracker(input: {
    readonly runtime: YouTubeProcessingRuntime
    readonly now?: () => number
}): PostPublishCheck & { readonly readConfirmedReceipt: ReadConfirmedPublicationReceipt } {
    const now = input.now ?? Date.now
    const checkpoints = input.runtime.youtubeUploadCheckpoints

    const readConfirmedReceipt: ReadConfirmedPublicationReceipt = async (projectId, jobId) => {
        const videoId = await checkpoints.readConfirmedVideoId(projectId, jobId)
        return videoId
            ? {
                  type: 'published',
                  externalId: videoId,
                  externalUrl: `https://www.youtube.com/watch?v=${videoId}`,
              }
            : null
    }

    return {
        readConfirmedReceipt,
        kind: 'youtube-processing',
        getNextEventAt: () => checkpoints.getNextProcessingCheckAt(),
        async processDueEvent(): Promise<boolean> {
            const at = now()
            const due = await checkpoints.readDueProcessingCheck(at)
            if (!due) return false

            if (at - due.publishedAt >= processingWindowMs) {
                await checkpoints.recordProcessingCheck({
                    projectId: due.projectId,
                    jobId: due.jobId,
                    state: 'unconfirmed',
                    reason: 'YouTube did not finish processing within 48 hours',
                    checkedAt: at,
                    nextCheckAt: null,
                })
                return true
            }

            if (!due.credentialId || !due.expectedChannelId) {
                await checkpoints.recordProcessingCheck({
                    projectId: due.projectId,
                    jobId: due.jobId,
                    state: 'unavailable',
                    reason: 'YouTube channel connection is unavailable',
                    checkedAt: at,
                    nextCheckAt: null,
                })
                return true
            }

            const application = await input.runtime.resolveYouTubeApplication(
                due.providerApplicationId
            )
            if (!application) {
                await checkpoints.recordProcessingCheck({
                    projectId: due.projectId,
                    jobId: due.jobId,
                    state: 'unavailable',
                    reason: 'YouTube platform setup is unavailable',
                    checkedAt: at,
                    nextCheckAt: null,
                })
                return true
            }

            const fetcher = application.fetcher ?? fetch
            const signal = AbortSignal.timeout(30_000)
            const credential = await resolveYouTubeAccessToken({
                projectId: due.projectId,
                credentialId: due.credentialId,
                expectedChannelId: due.expectedChannelId,
                application,
                fetcher,
                signal,
                withPublisherCredentialRefresh:
                    input.runtime.credentialStore.withPublisherCredentialRefresh,
            })

            if (credential.kind === 'reconnect') {
                await checkpoints.recordProcessingCheck({
                    projectId: due.projectId,
                    jobId: due.jobId,
                    state: 'unavailable',
                    reason: 'Reconnect the YouTube channel to check video processing',
                    checkedAt: at,
                    nextCheckAt: null,
                })
                return true
            }

            if (credential.kind === 'retry') {
                await checkpoints.recordProcessingCheck({
                    projectId: due.projectId,
                    jobId: due.jobId,
                    state: 'processing',
                    checkedAt: at,
                    nextCheckAt: at + retryDelayMs,
                })
                return true
            }

            const client = createYouTubeUploadClient(fetcher)
            const status = await client.readVideoStatus({
                accessToken: credential.accessToken,
                videoId: due.videoId,
                signal,
                expectedChannelId: due.expectedChannelId,
            })

            if (status.kind === 'processed') {
                const visibilityMatches =
                    due.expectedPrivacy === null || status.privacy === due.expectedPrivacy
                await checkpoints.recordProcessingCheck({
                    projectId: due.projectId,
                    jobId: due.jobId,
                    state: visibilityMatches ? 'processed' : 'visibility_mismatch',
                    reason: visibilityMatches
                        ? null
                        : `YouTube reported ${status.privacy} visibility instead of ${due.expectedPrivacy}`,
                    actualPrivacy: status.privacy,
                    checkedAt: at,
                    nextCheckAt: null,
                })
                return true
            }

            if (
                status.kind === 'processing' ||
                status.kind === 'unconfirmed' ||
                status.kind === 'throttled'
            ) {
                const delay = 'retryAfterMs' in status ? status.retryAfterMs : undefined
                await checkpoints.recordProcessingCheck({
                    projectId: due.projectId,
                    jobId: due.jobId,
                    state: 'processing',
                    actualPrivacy: status.kind === 'processing' ? status.privacy : null,
                    checkedAt: at,
                    nextCheckAt: at + Math.max(retryDelayMs, delay ?? 0),
                })
                return true
            }

            if (status.kind === 'failed') {
                await checkpoints.recordProcessingCheck({
                    projectId: due.projectId,
                    jobId: due.jobId,
                    state: 'failed',
                    reason: status.reason,
                    checkedAt: at,
                    nextCheckAt: null,
                })
                return true
            }

            if (status.kind === 'processing-rejected') {
                await checkpoints.recordProcessingCheck({
                    projectId: due.projectId,
                    jobId: due.jobId,
                    state: 'rejected',
                    reason: status.reason,
                    checkedAt: at,
                    nextCheckAt: null,
                })
                return true
            }

            if (status.kind === 'deleted' || status.kind === 'missing') {
                await checkpoints.recordProcessingCheck({
                    projectId: due.projectId,
                    jobId: due.jobId,
                    state: status.kind,
                    checkedAt: at,
                    nextCheckAt: null,
                })
                return true
            }

            if (status.kind === 'channel-mismatch') {
                await checkpoints.recordProcessingCheck({
                    projectId: due.projectId,
                    jobId: due.jobId,
                    state: 'channel_mismatch',
                    reason: 'YouTube returned this video under a different channel',
                    checkedAt: at,
                    nextCheckAt: null,
                })
                return true
            }

            await checkpoints.recordProcessingCheck({
                projectId: due.projectId,
                jobId: due.jobId,
                state: 'unavailable',
                reason: 'YouTube could not confirm the uploaded video status',
                checkedAt: at,
                nextCheckAt: null,
            })
            return true
        },
    }
}
