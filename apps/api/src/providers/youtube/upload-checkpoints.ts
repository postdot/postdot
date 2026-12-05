import { DomainInvariantError } from '@postdot/core'
import {
    encryptedSecretEnvelopeVersion,
    jsonExtractTextSql,
    type DatabaseHandle,
    type SecretCipher,
    type StoredSecretGroup,
} from '@postdot/db'

export interface YouTubeUploadClaim {
    projectId: string
    jobId: string
    executionRevisionId: string
    claimToken: string
}

export type YouTubeUploadCheckpoint =
    | { kind: 'uploading'; sessionUrl: string; createdAt: number }
    | {
          kind: 'received'
          videoId: string
          createdAt: number
          confirmation: 'confirmed' | 'channel_mismatch' | 'legacy'
      }

export type YouTubeVideoPrivacy = 'private' | 'unlisted' | 'public'

export type YouTubeVideoProcessingState =
    | 'processing'
    | 'processed'
    | 'failed'
    | 'rejected'
    | 'deleted'
    | 'missing'
    | 'channel_mismatch'
    | 'visibility_mismatch'
    | 'unavailable'
    | 'unconfirmed'

export interface YouTubeVideoProcessingRecord {
    readonly projectId: string
    readonly jobId: string
    readonly publicationId: string
    readonly executionRevisionId: string
    readonly videoId: string
    readonly state: YouTubeVideoProcessingState
    readonly reason: string | null
    readonly actualPrivacy: YouTubeVideoPrivacy | null
    readonly checkedAt: number | null
    readonly nextCheckAt: number | null
    readonly createdAt: number
}

export interface YouTubeDueProcessingCheck {
    readonly projectId: string
    readonly jobId: string
    readonly publicationId: string
    readonly channelId: string
    readonly executionRevisionId: string
    readonly videoId: string
    readonly expectedPrivacy: YouTubeVideoPrivacy | null
    readonly publishedAt: number
    readonly credentialId: string | null
    readonly expectedChannelId: string | null
    readonly providerApplicationId: string | null
}

export function createYouTubeUploadCheckpointStore(
    { sql }: DatabaseHandle,
    cipher: SecretCipher,
    now: () => number = Date.now
) {
    type ClaimParams = [
        projectId: string,
        jobId: string,
        executionRevisionId: string,
        claimToken: string,
        at: number,
    ]

    const currentClaim = `
        select 1
        from jobs
        join publication_execution_revisions revision
          on revision.project_id = jobs.project_id and revision.job_id = jobs.id
        join project_channel_profile_contexts profile
          on profile.project_id = revision.project_id and profile.id = revision.profile_version_id
        where profile.origin = 'built_in'
          and ${jsonExtractTextSql(sql.dialect, 'profile.profile_json', ['execution', 'kind'])} = 'built_in'
          and ${jsonExtractTextSql(sql.dialect, 'profile.profile_json', ['execution', 'contractId'])} = 'youtube'
          and ${jsonExtractTextSql(sql.dialect, 'profile.profile_json', ['execution', 'revision'])} = 'video-v1'
          and jobs.project_id = ?1 and jobs.id = ?2 and revision.id = ?3
          and jobs.state = 'running' and jobs.claim_token = ?4
          and jobs.lease_expires_at > ?5 and jobs.effect_started_at is not null
    `
    const claimIsActive = sql.statement<{ valid: number }, ClaimParams>(currentClaim)
    const read = sql.statement<
        {
            sessionKeyId: string | null
            sessionNonce: Uint8Array | null
            sessionCiphertext: Uint8Array | null
            videoId: string | null
            processingState: string | null
            createdAt: number
        },
        ClaimParams
    >(`
        select session_key_id as sessionKeyId, session_nonce as sessionNonce,
               session_ciphertext as sessionCiphertext, video_id as videoId,
               processing_state as processingState, created_at as createdAt
        from youtube_upload_checkpoints
        where project_id = ?1 and job_id = ?2 and execution_revision_id = ?3
          and exists (${currentClaim})
    `)
    const insert = sql.statement<
        { changes: number },
        [...ClaimParams, string, Uint8Array, Uint8Array]
    >(`
        insert into youtube_upload_checkpoints (
            project_id, job_id, execution_revision_id, created_at, session_key_id, session_nonce, session_ciphertext
        )
        select ?1, ?2, ?3, ?5, ?6, ?7, ?8 where exists (${currentClaim})
        on conflict (project_id, job_id) do nothing
    `)
    const record = sql.statement<
        { changes: number },
        [...ClaimParams, string, YouTubeVideoPrivacy | null, 'processing' | 'channel_mismatch']
    >(`
        update youtube_upload_checkpoints
        set video_id = ?6,
            session_key_id = null,
            session_nonce = null,
            session_ciphertext = null,
            processing_state = coalesce(processing_state, ?8),
            actual_privacy = coalesce(?7, actual_privacy),
            processing_next_check_at = case when ?8 = 'processing' then coalesce(processing_next_check_at, ?5) end
        where project_id = ?1 and job_id = ?2 and execution_revision_id = ?3
          and (video_id is null or video_id = ?6) and exists (${currentClaim})
    `)
    const confirmedVideoId = sql.statement<{ videoId: string }, [string, string]>(`
        select video_id as videoId from youtube_upload_checkpoints
        where project_id = ?1 and job_id = ?2 and video_id is not null
          and processing_state = 'processing'
    `)
    const nextProcessingCheck = sql.statement<{ nextAt: number | null }, []>(`
        select min(c.processing_next_check_at) as nextAt
        from youtube_upload_checkpoints c
        join jobs j on j.project_id = c.project_id and j.id = c.job_id
        join publications p on p.project_id = j.project_id and p.id = j.publication_id
        where c.video_id is not null
          and c.processing_state = 'processing'
          and c.processing_next_check_at is not null
          and p.state = 'published' and p.external_id = c.video_id
          and j.state = 'succeeded' and p.remote_removed_at is null
    `)
    const listDueProcessing = sql.statement<
        {
            projectId: string
            jobId: string
            publicationId: string
            channelId: string
            executionRevisionId: string
            videoId: string
            expectedPrivacy: string | null
            publishedAt: number
            credentialId: string | null
            expectedChannelId: string | null
            providerApplicationId: string | null
        },
        [at: number]
    >(`
        select c.project_id as projectId,
               c.job_id as jobId,
               p.id as publicationId,
               p.channel_id as channelId,
               c.execution_revision_id as executionRevisionId,
               c.video_id as videoId,
               ${jsonExtractTextSql(sql.dialect, 'r.content_json', ['privacy'])} as expectedPrivacy,
               p.published_at as publishedAt,
               pc.credential_id as credentialId,
               ${jsonExtractTextSql(sql.dialect, 'r.destination_snapshot_json', ['destinationId'])} as expectedChannelId,
               cred.provider_application_id as providerApplicationId
        from youtube_upload_checkpoints c
        join jobs j on j.project_id = c.project_id and j.id = c.job_id
        join publications p on p.project_id = j.project_id and p.id = j.publication_id
        join publication_execution_revisions r
          on r.project_id = c.project_id and r.id = c.execution_revision_id
        left join project_channel_attachments att
          on att.project_id = p.project_id and att.channel_id = p.channel_id
        left join project_channel_publishers cp
          on cp.project_id = p.project_id and cp.channel_id = p.channel_id
        left join publishers pub
          on pub.workspace_id = att.workspace_id and pub.channel_id = cp.channel_id and pub.id = cp.publisher_id
         and pub.kind = 'youtube'
        left join publisher_connections pc
          on pc.workspace_id = pub.workspace_id and pc.publisher_id = pub.id
        left join publisher_credentials cred
          on cred.workspace_id = pc.workspace_id and cred.id = pc.credential_id
        where c.video_id is not null
          and c.processing_state = 'processing'
          and c.processing_next_check_at is not null
          and c.processing_next_check_at <= ?1
          and p.state = 'published' and p.external_id = c.video_id
          and j.state = 'succeeded' and p.remote_removed_at is null
        order by c.processing_next_check_at, c.job_id
        limit 1
    `)
    const updateProcessing = sql.statement<
        { changes: number },
        [
            state: YouTubeVideoProcessingState,
            reason: string | null,
            actualPrivacy: YouTubeVideoPrivacy | null,
            checkedAt: number,
            nextCheckAt: number | null,
            projectId: string,
            jobId: string,
        ]
    >(`
        update youtube_upload_checkpoints
        set processing_state = ?1,
            processing_reason = ?2,
            actual_privacy = coalesce(?3, actual_privacy),
            processing_checked_at = ?4,
            processing_next_check_at = ?5
        where project_id = ?6 and job_id = ?7 and video_id is not null
    `)
    const readProcessing = sql.statement<
        {
            projectId: string
            jobId: string
            publicationId: string
            executionRevisionId: string
            videoId: string
            state: YouTubeVideoProcessingState | null
            reason: string | null
            actualPrivacy: YouTubeVideoPrivacy | null
            checkedAt: number | null
            nextCheckAt: number | null
            createdAt: number
        },
        [projectId: string, publicationId: string]
    >(`
        select c.project_id as projectId,
               c.job_id as jobId,
               j.publication_id as publicationId,
               c.execution_revision_id as executionRevisionId,
               c.video_id as videoId,
               c.processing_state as state,
               c.processing_reason as reason,
               c.actual_privacy as actualPrivacy,
               c.processing_checked_at as checkedAt,
               c.processing_next_check_at as nextCheckAt,
               c.created_at as createdAt
        from youtube_upload_checkpoints c
        join jobs j on j.project_id = c.project_id and j.id = c.job_id
        where c.project_id = ?1 and j.publication_id = ?2 and c.video_id is not null
        order by c.created_at desc, c.job_id desc
        limit 1
    `)

    const args = (claim: YouTubeUploadClaim, at: number): ClaimParams => [
        claim.projectId,
        claim.jobId,
        claim.executionRevisionId,
        claim.claimToken,
        at,
    ]
    const context = (claim: YouTubeUploadClaim) => ({
        recordId: claim.executionRevisionId,
        purpose: [claim.projectId, claim.jobId, 'youtube-upload-session'],
    })

    return {
        async read(claim: YouTubeUploadClaim): Promise<YouTubeUploadCheckpoint | null> {
            const row = await sql.transaction(async () => {
                const parameters = args(claim, now())
                if (!(await claimIsActive.get(...parameters))) {
                    throw new DomainInvariantError(
                        'claim_mismatch',
                        'The YouTube upload claim has expired'
                    )
                }
                return read.get(...parameters)
            }, 'deferred')
            if (!row) return null
            if (row.videoId)
                return {
                    kind: 'received',
                    videoId: row.videoId,
                    createdAt: row.createdAt,
                    confirmation:
                        row.processingState === 'channel_mismatch'
                            ? 'channel_mismatch'
                            : row.processingState === null
                              ? 'legacy'
                              : 'confirmed',
                }
            if (!row.sessionKeyId || !row.sessionNonce || !row.sessionCiphertext) {
                throw new Error('YouTube upload checkpoint has an invalid session')
            }
            const sessionUrl = await cipher.decrypt(context(claim), {
                version: encryptedSecretEnvelopeVersion,
                keyId: row.sessionKeyId,
                nonce: row.sessionNonce,
                ciphertext: row.sessionCiphertext,
            })
            return { kind: 'uploading', sessionUrl, createdAt: row.createdAt }
        },
        async start(claim: YouTubeUploadClaim, sessionUrl: string): Promise<boolean> {
            const envelope = await cipher.encrypt(context(claim), sessionUrl)
            const saved = await insert.run(
                ...args(claim, now()),
                envelope.keyId,
                envelope.nonce,
                envelope.ciphertext
            )
            return saved.changes === 1
        },
        async recordVideo(
            claim: YouTubeUploadClaim,
            videoId: string,
            options?: {
                readonly privacy?: YouTubeVideoPrivacy | null
                readonly channelMismatch?: boolean
            }
        ): Promise<boolean> {
            if (!/^[A-Za-z0-9_-]{11}$/.test(videoId)) throw new Error('Invalid YouTube video ID')
            return (
                (
                    await record.run(
                        ...args(claim, now()),
                        videoId,
                        options?.privacy ?? null,
                        options?.channelMismatch ? 'channel_mismatch' : 'processing'
                    )
                ).changes === 1
            )
        },
        async readConfirmedVideoId(projectId: string, jobId: string): Promise<string | null> {
            return (await confirmedVideoId.get(projectId, jobId))?.videoId ?? null
        },
        async getNextProcessingCheckAt(): Promise<number | null> {
            return (await nextProcessingCheck.get())?.nextAt ?? null
        },
        async readDueProcessingCheck(
            at: number = now()
        ): Promise<YouTubeDueProcessingCheck | null> {
            const row = await listDueProcessing.get(at)
            if (!row) return null
            const expectedPrivacy =
                row.expectedPrivacy === 'private' ||
                row.expectedPrivacy === 'unlisted' ||
                row.expectedPrivacy === 'public'
                    ? row.expectedPrivacy
                    : null
            return {
                projectId: row.projectId,
                jobId: row.jobId,
                publicationId: row.publicationId,
                channelId: row.channelId,
                executionRevisionId: row.executionRevisionId,
                videoId: row.videoId,
                expectedPrivacy,
                publishedAt: row.publishedAt,
                credentialId: row.credentialId,
                expectedChannelId: row.expectedChannelId,
                providerApplicationId: row.providerApplicationId,
            }
        },
        async recordProcessingCheck(input: {
            readonly projectId: string
            readonly jobId: string
            readonly state: YouTubeVideoProcessingState
            readonly reason?: string | null
            readonly actualPrivacy?: YouTubeVideoPrivacy | null
            readonly checkedAt?: number
            readonly nextCheckAt: number | null
        }): Promise<boolean> {
            return (
                (
                    await updateProcessing.run(
                        input.state,
                        input.reason ?? null,
                        input.actualPrivacy ?? null,
                        input.checkedAt ?? now(),
                        input.nextCheckAt,
                        input.projectId,
                        input.jobId
                    )
                ).changes === 1
            )
        },
        async readProcessingStatus(
            projectId: string,
            publicationId: string
        ): Promise<YouTubeVideoProcessingRecord | null> {
            const row = await readProcessing.get(projectId, publicationId)
            if (!row) return null
            return {
                projectId: row.projectId,
                jobId: row.jobId,
                publicationId: row.publicationId,
                executionRevisionId: row.executionRevisionId,
                videoId: row.videoId,
                state: row.state ?? 'processing',
                reason: row.reason,
                actualPrivacy: row.actualPrivacy,
                checkedAt: row.checkedAt,
                nextCheckAt: row.nextCheckAt,
                createdAt: row.createdAt,
            }
        },
    }
}

export const youtubeUploadSecretGroup: StoredSecretGroup = {
    table: 'youtube_upload_checkpoints',
    domain: 'postdot.youtube-upload-session',
    key: 'session_key_id',
    version: null,
    identity: ['project_id', 'job_id'],
    recordId: 'execution_revision_id',
    columns: [
        {
            ciphertext: 'session_ciphertext',
            nonce: 'session_nonce',
            purpose: ['$project_id', '$job_id', 'youtube-upload-session'],
        },
    ],
}
