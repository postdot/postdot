import { useQuery, type QueryClient } from '@tanstack/react-query'

import { api, type Backup, type BackupActivity, type BackupProblem } from '@/lib/api'
import { ApiError, formatApiError } from '@/lib/api-error'
import { formatViewerDateTime } from '@/lib/date-time'
import { formatBytes } from '@/lib/format'
import * as m from '@/paraglide/messages.js'

export const backupsQueryKey = ['installation-backups'] as const
const historyQueryKey = ['installation-backups-history'] as const

/** The backups, read again every second while something runs. */
export function useBackups(enabled = true) {
    return useQuery({
        queryKey: backupsQueryKey,
        queryFn: api.listBackups,
        enabled,
        refetchInterval: query => (query.state.data?.activity ? 1_000 : false),
    })
}

export function useBackupHistory(enabled: boolean) {
    return useQuery({ queryKey: historyQueryKey, queryFn: api.listBackupHistory, enabled })
}

export async function refreshBackups(client: QueryClient): Promise<void> {
    await Promise.all([
        client.invalidateQueries({ queryKey: backupsQueryKey }),
        client.invalidateQueries({ queryKey: historyQueryKey }),
    ])
}

export function backupStepText(step: BackupActivity['step'] | 'placing'): string {
    switch (step) {
        case 'preparing':
            return m.backups_step_preparing_label()
        case 'database':
            return m.backups_step_database()
        case 'files':
            return m.backups_step_files()
        case 'sending':
            return m.backups_step_sending()
        case 'fetching':
            return m.backups_step_fetching_label()
        case 'checking':
            return m.backups_step_checking()
        case 'saving':
            return m.backups_step_saving()
        case 'stopping':
            return m.backups_step_stopping_label()
        case 'placing':
            return m.backups_step_placing_label()
    }
}

export function backupProblemText(problem: BackupProblem, locale: string): string {
    switch (problem.code) {
        case 'disk_full':
            return problem.neededBytes === null || problem.freeBytes === null
                ? m.backups_problem_failed()
                : m.backups_problem_disk_full({
                      needed: formatBytes(problem.neededBytes, locale),
                      free: formatBytes(problem.freeBytes, locale),
                  })
        case 'not_allowed':
            return m.backups_problem_not_allowed()
        case 'busy':
            return m.backups_problem_busy()
        case 'not_a_backup':
            return m.backups_problem_not_a_backup()
        case 'incomplete':
            return m.backups_problem_incomplete()
        case 'damaged':
            return m.backups_problem_damaged_label()
        case 'newer_version':
            return m.backups_problem_newer_version()
        case 'other_media_storage':
            return m.backups_problem_other_storage()
        default:
            return problem.code.startsWith('bucket_')
                ? backupBucketProblemText(problem.code.slice('bucket_'.length))
                : m.backups_problem_failed()
    }
}

/** What a failure means for the person: what is not saved, or not copied, and why. */
export function backupFailureText(
    failure: BackupProblem,
    lastBackupAt: number | null,
    locale: string
): string {
    const reason = backupProblemText(failure, locale)
    if (failure.code.startsWith('bucket_')) return `${m.backups_problem_copy()} ${reason}`
    return `${reason} ${lastSavedText(lastBackupAt, locale)}`
}

/** One line for an overview, which leaves the reason to the page. */
export function backupFailureSummary(
    failure: BackupProblem,
    lastBackupAt: number | null,
    locale: string
): string {
    return failure.code.startsWith('bucket_')
        ? m.backups_problem_copy()
        : lastSavedText(lastBackupAt, locale)
}

function lastSavedText(lastBackupAt: number | null, locale: string): string {
    return lastBackupAt === null
        ? m.backups_failure_never()
        : m.backups_failure_since_label({ date: formatViewerDateTime(lastBackupAt, locale) })
}

export function backupBucketProblemText(code: string): string {
    switch (code) {
        case 'same_as_media':
            return m.backups_problem_same_as_media()
        case 'bucket_unknown':
            return m.backups_problem_bucket_unknown()
        case 'wrong_keys':
            return m.backups_problem_wrong_keys()
        case 'not_allowed':
            return m.backups_problem_bucket_not_allowed()
        case 'unreachable':
            return m.backups_problem_unreachable()
        default:
            return m.backups_problem_bucket_failed()
    }
}

/** What a refused request says, in the words of this page when it has some. */
export function backupErrorText(error: unknown, locale: string): string {
    if (!(error instanceof ApiError)) return formatApiError(error)
    switch (error.code) {
        case 'wrong_password':
            return m.backups_error_wrong_password()
        case 'too_many_attempts':
            return m.backups_error_too_many_attempts_label()
        case 'sign_in_again':
            return m.backups_error_sign_in_again()
        case 'wrong_address':
            return m.backups_error_wrong_address()
        case 'expired':
            return m.backups_error_expired()
        case 'disk_full':
        case 'busy':
        case 'not_a_backup':
        case 'incomplete':
        case 'damaged':
        case 'newer_version':
            return backupProblemText({ code: error.code, ...error.disk }, locale)
        default:
            return error.code.startsWith('bucket_')
                ? backupBucketProblemText(error.code.slice('bucket_'.length))
                : formatApiError(error)
    }
}

export function backupOriginText(backup: Backup): string {
    if (backup.uploaded) return m.backups_origin_uploaded()
    switch (backup.contents?.origin) {
        case undefined:
            return m.backups_unreadable()
        case 'automatic':
            return m.backups_origin_automatic()
        case 'before_restore':
            return m.backups_origin_before_restore()
        case 'command':
            return m.backups_origin_command()
        case 'manual':
            return backup.contents?.madeBy
                ? m.backups_origin_person({ name: backup.contents.madeBy })
                : m.backups_origin_manual()
    }
}

export function backupDate(backup: Pick<Backup, 'createdAt'>, locale: string): string {
    return formatViewerDateTime(backup.createdAt, locale)
}

/**
 * Sends a file piece by piece, and again the piece whose answer was lost. Resolves with the
 * name it has in the list of backups.
 */
export async function uploadBackup(
    file: File,
    onProgress: (sentBytes: number) => void,
    signal: AbortSignal
): Promise<string> {
    const { id, chunkBytes } = await api.startBackupUpload(file.size)
    try {
        let offset = 0
        let failures = 0
        while (true) {
            signal.throwIfAborted()
            try {
                const answer = await api.sendBackupPiece(
                    id,
                    offset,
                    file.slice(offset, offset + chunkBytes),
                    signal
                )
                if (answer.name !== null) return answer.name
                offset = answer.receivedBytes
                failures = 0
                onProgress(offset)
            } catch (error) {
                failures += 1
                // A refusal is an answer. Only a connection that broke is worth another try.
                const refused = error instanceof ApiError && error.status > 0 && error.status < 500
                if (signal.aborted || refused || failures > 3) throw error
                await new Promise(resolve => setTimeout(resolve, failures * 1_000))
            }
        }
    } catch (error) {
        await api.cancelBackupUpload(id).catch(() => {})
        throw error
    }
}
