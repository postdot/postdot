import type { DatabaseHandle } from './client'

/**
 * Provider-neutral SQL predicate checking whether a publication job has an
 * active or completed resumable-upload checkpoint.
 */
export function resumableUploadCheckpointExistsSql(
    projectIdColumn: string,
    jobIdColumn: string
): string {
    return `
        exists (
            select 1
            from resumable_upload_checkpoints
            where resumable_upload_checkpoints.project_id = ${projectIdColumn}
              and resumable_upload_checkpoints.job_id = ${jobIdColumn}
        )
    `
}

export interface ResumableUploadCheckpointReader {
    hasCheckpoint(projectId: string, jobId: string): Promise<boolean>
}

export function createResumableUploadCheckpointReader(
    database: DatabaseHandle
): ResumableUploadCheckpointReader {
    const existsStatement = database.sql.statement<
        { readonly found: number },
        [projectId: string, jobId: string]
    >(`
        select 1 as found
        from resumable_upload_checkpoints
        where project_id = ?1
          and job_id = ?2
    `)

    return {
        async hasCheckpoint(projectId: string, jobId: string): Promise<boolean> {
            return (await existsStatement.get(projectId, jobId)) !== null
        },
    }
}
