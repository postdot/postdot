import { DomainInvariantError } from '@postdot/core'

import type { DatabaseHandle } from './client'
import { encryptedSecretEnvelopeVersion, type SecretCipher } from './encrypted-secret-crypto'
import { jsonExtractTextSql } from './sql/dialect'

export interface YouTubeUploadClaim {
    projectId: string
    jobId: string
    executionRevisionId: string
    claimToken: string
}

export type YouTubeUploadCheckpoint =
    | { kind: 'uploading'; sessionUrl: string; createdAt: number }
    | { kind: 'received'; videoId: string; createdAt: number }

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
            createdAt: number
        },
        ClaimParams
    >(`
        select session_key_id as sessionKeyId, session_nonce as sessionNonce,
               session_ciphertext as sessionCiphertext, video_id as videoId, created_at as createdAt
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
    const record = sql.statement<{ changes: number }, [...ClaimParams, string]>(`
        update youtube_upload_checkpoints
        set video_id = ?6, session_key_id = null, session_nonce = null, session_ciphertext = null
        where project_id = ?1 and job_id = ?2 and execution_revision_id = ?3
          and (video_id is null or video_id = ?6) and exists (${currentClaim})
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
                return { kind: 'received', videoId: row.videoId, createdAt: row.createdAt }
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
        async recordVideo(claim: YouTubeUploadClaim, videoId: string): Promise<boolean> {
            if (!/^[A-Za-z0-9_-]{11}$/.test(videoId)) throw new Error('Invalid YouTube video ID')
            return (await record.run(...args(claim, now()), videoId)).changes === 1
        },
    }
}
