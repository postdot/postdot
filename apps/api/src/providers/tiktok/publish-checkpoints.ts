import { DomainInvariantError } from '@postdot/core'
import {
    encryptedSecretEnvelopeVersion,
    jsonExtractTextSql,
    type DatabaseHandle,
    type SecretCipher,
    type StoredSecretGroup,
} from '@postdot/db'
import { isTikTokPublishId } from '@postdot/tiktok'

export interface TikTokPublishClaim {
    projectId: string
    jobId: string
    executionRevisionId: string
    claimToken: string
}

export type TikTokPublishCheckpoint =
    | {
          kind: 'uploading'
          publishId: string
          uploadUrl: string
          uploadedBytes: number
          createdAt: number
      }
    | { kind: 'processing' | 'complete' | 'failed'; publishId: string; createdAt: number }

export function createTikTokPublishCheckpointStore(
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
          and ${jsonExtractTextSql(sql.dialect, 'profile.profile_json', ['execution', 'contractId'])} = 'tiktok'
          and ${jsonExtractTextSql(sql.dialect, 'profile.profile_json', ['execution', 'revision'])} = 'video-photo-v1'
          and jobs.project_id = ?1 and jobs.id = ?2 and revision.id = ?3
          and jobs.state = 'running' and jobs.claim_token = ?4
          and jobs.lease_expires_at > ?5 and jobs.effect_started_at is not null
    `
    const claimIsActive = sql.statement<{ valid: number }, ClaimParams>(currentClaim)
    const readRow = sql.statement<
        {
            publishId: string
            state: string
            uploadKeyId: string | null
            uploadNonce: Uint8Array | null
            uploadCiphertext: Uint8Array | null
            uploadedBytes: number
            createdAt: number
        },
        ClaimParams
    >(`
        select publish_id as publishId, state,
               upload_key_id as uploadKeyId, upload_nonce as uploadNonce,
               upload_ciphertext as uploadCiphertext, uploaded_bytes as uploadedBytes,
               created_at as createdAt
        from tiktok_publish_checkpoints
        where project_id = ?1 and job_id = ?2 and execution_revision_id = ?3
          and exists (${currentClaim})
    `)
    const insertUpload = sql.statement<
        { changes: number },
        [...ClaimParams, string, string, Uint8Array, Uint8Array, number]
    >(`
        insert into tiktok_publish_checkpoints (
            project_id, job_id, execution_revision_id, publish_id, state,
            upload_key_id, upload_nonce, upload_ciphertext, uploaded_bytes, created_at
        )
        select ?1, ?2, ?3, ?6, 'uploading', ?7, ?8, ?9, ?10, ?5 where exists (${currentClaim})
        on conflict (project_id, job_id) do nothing
    `)
    const updateProgressStatement = sql.statement<{ changes: number }, [...ClaimParams, number]>(
        `
        update tiktok_publish_checkpoints
        set uploaded_bytes = ?6
        where project_id = ?1 and job_id = ?2 and execution_revision_id = ?3
          and state = 'uploading' and uploaded_bytes <= ?6 and exists (${currentClaim})
    `
    )
    const updateState = sql.statement<
        { changes: number },
        [...ClaimParams, 'processing' | 'complete' | 'failed']
    >(`
        update tiktok_publish_checkpoints
        set state = ?6,
            upload_key_id = case when ?6 = 'processing' then null else upload_key_id end,
            upload_nonce = case when ?6 = 'processing' then null else upload_nonce end,
            upload_ciphertext = case when ?6 = 'processing' then null else upload_ciphertext end
        where project_id = ?1 and job_id = ?2 and execution_revision_id = ?3
          and state in ('uploading', 'processing') and exists (${currentClaim})
    `)
    const insertProcessing = sql.statement<{ changes: number }, [...ClaimParams, string]>(`
        insert into tiktok_publish_checkpoints (
            project_id, job_id, execution_revision_id, publish_id, state, created_at
        )
        select ?1, ?2, ?3, ?6, 'processing', ?5 where exists (${currentClaim})
        on conflict (project_id, job_id) do nothing
    `)

    const args = (claim: TikTokPublishClaim, at: number): ClaimParams => [
        claim.projectId,
        claim.jobId,
        claim.executionRevisionId,
        claim.claimToken,
        at,
    ]
    const context = (claim: TikTokPublishClaim) => ({
        recordId: claim.executionRevisionId,
        purpose: [claim.projectId, claim.jobId, 'tiktok-upload-url'],
    })

    return {
        async read(claim: TikTokPublishClaim): Promise<TikTokPublishCheckpoint | null> {
            const row = await sql.transaction(async () => {
                const parameters = args(claim, now())
                if (!(await claimIsActive.get(...parameters))) {
                    throw new DomainInvariantError(
                        'claim_mismatch',
                        'The TikTok publish claim has expired'
                    )
                }
                return readRow.get(...parameters)
            }, 'deferred')
            if (!row) return null
            if (!isTikTokPublishId(row.publishId)) {
                throw new Error('TikTok publish checkpoint has an invalid publish identity')
            }
            if (row.state === 'uploading') {
                if (!row.uploadKeyId || !row.uploadNonce || !row.uploadCiphertext) {
                    throw new Error('TikTok publish checkpoint has an invalid upload address')
                }
                const uploadUrl = await cipher.decrypt(context(claim), {
                    version: encryptedSecretEnvelopeVersion,
                    keyId: row.uploadKeyId,
                    nonce: row.uploadNonce,
                    ciphertext: row.uploadCiphertext,
                })
                return {
                    kind: 'uploading',
                    publishId: row.publishId,
                    uploadUrl,
                    uploadedBytes: row.uploadedBytes,
                    createdAt: row.createdAt,
                }
            }
            if (row.state === 'processing' || row.state === 'complete' || row.state === 'failed') {
                return { kind: row.state, publishId: row.publishId, createdAt: row.createdAt }
            }
            throw new Error('TikTok publish checkpoint has an invalid state')
        },

        async startUpload(
            claim: TikTokPublishClaim,
            publishId: string,
            uploadUrl: string
        ): Promise<boolean> {
            if (!isTikTokPublishId(publishId)) throw new Error('Invalid TikTok publish identity')
            const envelope = await cipher.encrypt(context(claim), uploadUrl)
            const saved = await insertUpload.run(
                ...args(claim, now()),
                publishId,
                envelope.keyId,
                envelope.nonce,
                envelope.ciphertext,
                0
            )
            return saved.changes === 1
        },

        async recordProcessing(claim: TikTokPublishClaim, publishId: string): Promise<boolean> {
            if (!isTikTokPublishId(publishId)) throw new Error('Invalid TikTok publish identity')
            const saved = await insertProcessing.run(...args(claim, now()), publishId)
            return saved.changes === 1
        },

        async updateProgress(claim: TikTokPublishClaim, uploadedBytes: number): Promise<boolean> {
            if (!Number.isSafeInteger(uploadedBytes) || uploadedBytes < 0)
                throw new Error('Invalid TikTok upload progress')
            return (
                (await updateProgressStatement.run(...args(claim, now()), uploadedBytes))
                    .changes === 1
            )
        },

        async markProcessing(claim: TikTokPublishClaim): Promise<boolean> {
            return (await updateState.run(...args(claim, now()), 'processing')).changes === 1
        },

        async markComplete(claim: TikTokPublishClaim): Promise<boolean> {
            return (await updateState.run(...args(claim, now()), 'complete')).changes === 1
        },

        async markFailed(claim: TikTokPublishClaim): Promise<boolean> {
            return (await updateState.run(...args(claim, now()), 'failed')).changes === 1
        },
    }
}

export const tiktokPublishSecretGroup: StoredSecretGroup = {
    table: 'tiktok_publish_checkpoints',
    domain: 'postdot.tiktok-upload-url',
    key: 'upload_key_id',
    version: null,
    identity: ['project_id', 'job_id'],
    recordId: 'execution_revision_id',
    columns: [
        {
            ciphertext: 'upload_ciphertext',
            nonce: 'upload_nonce',
            purpose: ['$project_id', '$job_id', 'tiktok-upload-url'],
        },
    ],
}
