import type { PostdotClient } from '@postdot/client'

import { MobileApiError } from './api'
import { formatDateTime } from './dates'
import type { MobileLocale } from './i18n'
import { formatFileSize } from './media-library'
import { refusalWord } from './refusals'
import { read, routesOf, settled, type Call } from './routes'
import { studioKey, type Say, type StudioMessageKey } from './studio-messages'

export interface BackupProblem {
    readonly code: string
    readonly neededBytes: number | null
    readonly freeBytes: number | null
}

interface BackupContents {
    readonly origin: 'automatic' | 'manual' | 'before_restore' | 'command'
    readonly madeBy: string | null
    readonly postdotVersion: string | null
    readonly counts: {
        readonly posts: number
        readonly accounts: number
        readonly missingMediaFiles: number
    }
}

export interface Backup {
    readonly name: string
    readonly size: number
    readonly createdAt: number
    readonly onServer: boolean
    readonly inBucket: boolean
    readonly uploaded: boolean
    /** Null for a file that is not a readable backup: it can only be deleted. */
    readonly contents: BackupContents | null
}

export interface BackupActivity {
    readonly kind: 'backup' | 'check' | 'restore'
    readonly step: string
    readonly doneBytes: number
    readonly totalBytes: number
    readonly startedAt: number
}

export interface BackupSchedule {
    readonly automatic: boolean
    readonly hour: number
    readonly timeZone: string
    readonly keepCount: 7 | 14 | 30
}

export interface BackupBucket {
    readonly endpoint: string
    readonly region: string
    readonly bucket: string
    readonly prefix: string
    readonly accessKeyId: string
}

export interface BackupCheck {
    readonly id: string
    readonly name: string
    readonly checkedAt: number
    readonly problem: BackupProblem | null
    readonly createdAt: number | null
    readonly contents: BackupContents | null
    /** Whether the accounts of the networks still work with the key of this server. */
    readonly accounts: 'kept' | 'lost' | null
    readonly changes: {
        readonly postsCreated: number
        readonly postsChanged: number
        readonly postsPublished: number
    } | null
}

export interface Backups {
    /** False with PostgreSQL, which is backed up with its own tools. */
    readonly available: boolean
    /** Typed by the person who confirms a restore. */
    readonly address: string
    readonly confirmation: 'password' | 'recent_sign_in'
    readonly settings: BackupSchedule | null
    readonly nextAutomaticAt: number | null
    readonly lastBackupAt: number | null
    readonly failure: BackupProblem | null
    readonly activity: BackupActivity | null
    readonly check: BackupCheck | null
    readonly restart: 'container' | 'service' | 'nobody'
    readonly mediaInBucket: boolean
    readonly bucket:
        | (BackupBucket & { readonly hasSecret: boolean; readonly failure: string | null })
        | null
    readonly lastRestore: {
        readonly at: number
        readonly succeeded: boolean
        readonly backupCreatedAt: number | null
        readonly accounts: 'kept' | 'lost' | null
    } | null
    readonly backups: readonly Backup[]
}

export interface BackupEvent {
    readonly id: string
    readonly action: string
    readonly by: string | null
    readonly occurredAt: number
}

interface BucketInput extends BackupBucket {
    readonly secretAccessKey?: string
    readonly password?: string
}

interface Routes {
    readonly settings: {
        readonly backups: {
            (args: { readonly name: string }): {
                readonly delete: Call<unknown>
                readonly check: { readonly post: Call<unknown> }
                readonly download: {
                    readonly post: Call<{ readonly url: string }, { readonly password?: string }>
                }
            }
            readonly get: Call<Backups>
            readonly post: Call<unknown>
            readonly put: Call<unknown, BackupSchedule>
            readonly history: { readonly get: Call<{ readonly events: readonly BackupEvent[] }> }
            readonly bucket: {
                readonly put: Call<unknown, BucketInput>
                readonly delete: Call<unknown>
            }
            readonly check: { readonly delete: Call<unknown> }
            readonly restore: {
                readonly post: Call<
                    BackupActivity,
                    {
                        readonly checkId: string
                        readonly address: string
                        readonly password?: string
                    }
                >
            }
            readonly uploads: {
                (args: { readonly id: string }): { readonly delete: Call<unknown> }
                readonly post: Call<
                    { readonly id: string; readonly chunkBytes: number },
                    { readonly size: number }
                >
            }
        }
    }
}

const backupsOf = (client: PostdotClient) => routesOf<Routes>(client).settings.backups
const withPassword = (password: string) => (password === '' ? {} : { password })

export const readBackups = async (client: PostdotClient) => read(await backupsOf(client).get())
export const readBackupHistory = async (client: PostdotClient) =>
    read(await backupsOf(client).history.get()).events
export const startBackup = async (client: PostdotClient) => settled(await backupsOf(client).post())
export const saveSchedule = async (client: PostdotClient, schedule: BackupSchedule) =>
    settled(await backupsOf(client).put(schedule))
export const deleteBackup = async (client: PostdotClient, name: string) =>
    settled(await backupsOf(client)({ name }).delete())
export const checkBackup = async (client: PostdotClient, name: string) =>
    settled(await backupsOf(client)({ name }).check.post())
export const forgetCheck = async (client: PostdotClient) =>
    settled(await backupsOf(client).check.delete())
export const removeBucket = async (client: PostdotClient) =>
    settled(await backupsOf(client).bucket.delete())

/** An address that works once, for a minute, in this session. */
export const askDownload = async (client: PostdotClient, name: string, password: string) =>
    read(await backupsOf(client)({ name }).download.post(withPassword(password))).url

export const saveBucket = async (
    client: PostdotClient,
    { secretAccessKey, ...place }: BackupBucket & { readonly secretAccessKey: string },
    password: string
) =>
    settled(
        await backupsOf(client).bucket.put({
            ...place,
            ...(secretAccessKey === '' ? {} : { secretAccessKey }),
            ...withPassword(password),
        })
    )

export const restoreBackup = async (
    client: PostdotClient,
    checkId: string,
    address: string,
    password: string
) => read(await backupsOf(client).restore.post({ checkId, address, ...withPassword(password) }))

export const beginUpload = async (client: PostdotClient, size: number) =>
    read(await backupsOf(client).uploads.post({ size }))
export const cancelUpload = async (client: PostdotClient, id: string) =>
    settled(await backupsOf(client).uploads({ id }).delete())

const steps: Readonly<Record<string, StudioMessageKey>> = {
    database: studioKey('backups_step_database'),
    files: studioKey('backups_step_files'),
    sending: studioKey('backups_step_sending'),
    fetching: studioKey('backups_step_fetching_label'),
    checking: studioKey('backups_step_checking'),
    saving: studioKey('backups_step_saving'),
    stopping: studioKey('backups_step_stopping_label'),
    placing: studioKey('backups_step_placing_label'),
}
export const stepWord = (step: string): StudioMessageKey =>
    steps[step] ?? studioKey('backups_step_preparing_label')

const bucketProblems: Readonly<Record<string, StudioMessageKey>> = {
    same_as_media: studioKey('backups_problem_same_as_media'),
    bucket_unknown: studioKey('backups_problem_bucket_unknown'),
    wrong_keys: studioKey('backups_problem_wrong_keys'),
    not_allowed: studioKey('backups_problem_bucket_not_allowed'),
    unreachable: studioKey('backups_problem_unreachable'),
}
export const bucketProblem = (code: string): StudioMessageKey =>
    bucketProblems[code] ?? studioKey('backups_problem_bucket_failed')

const problems: Readonly<Record<string, StudioMessageKey>> = {
    not_allowed: studioKey('backups_problem_not_allowed'),
    busy: studioKey('backups_problem_busy'),
    not_a_backup: studioKey('backups_problem_not_a_backup'),
    incomplete: studioKey('backups_problem_incomplete'),
    damaged: studioKey('backups_problem_damaged_label'),
    newer_version: studioKey('backups_problem_newer_version'),
    other_media_storage: studioKey('backups_problem_other_storage'),
}
const inBucket = /^bucket_(.+)$/u

export function problemText(problem: BackupProblem, say: Say, locale: MobileLocale): string {
    const { code, neededBytes, freeBytes } = problem
    if (code === 'disk_full' && neededBytes !== null && freeBytes !== null)
        return say('backups_problem_disk_full', {
            needed: formatFileSize(neededBytes, locale),
            free: formatFileSize(freeBytes, locale),
        })
    const bucket = inBucket.exec(code)?.[1]
    if (bucket !== undefined) return say(bucketProblem(bucket))
    return say(problems[code] ?? studioKey('backups_problem_failed'))
}

/** What a failure means for the person: what is not saved, or not copied, and why. */
export function failureText(
    { failure, lastBackupAt }: Backups,
    say: Say,
    locale: MobileLocale
): string | null {
    if (failure === null) return null
    const reason = problemText(failure, say, locale)
    if (inBucket.test(failure.code)) return `${say('backups_problem_copy')} ${reason}`
    return `${reason} ${
        lastBackupAt === null
            ? say('backups_failure_never')
            : say('backups_failure_since_label', { date: formatDateTime(locale, lastBackupAt) })
    }`
}

const refusals: Readonly<Record<string, StudioMessageKey>> = {
    wrong_password: studioKey('backups_error_wrong_password'),
    too_many_attempts: studioKey('backups_error_too_many_attempts_label'),
    sign_in_again: studioKey('backups_error_sign_in_again'),
    wrong_address: studioKey('backups_error_wrong_address'),
    expired: studioKey('backups_error_expired'),
}

/** What a refused request says, in the words of this page when it has some. */
export function backupRefusal(error: unknown, say: Say, locale: MobileLocale): string {
    if (!(error instanceof MobileApiError)) return say(refusalWord(error))
    const { code, disk } = error
    const word = refusals[code]
    if (word !== undefined) return say(word)
    if (code === 'disk_full' || Object.hasOwn(problems, code) || inBucket.test(code))
        return problemText({ code, neededBytes: null, freeBytes: null, ...disk }, say, locale)
    return say(refusalWord(error))
}

const origins: Readonly<Record<BackupContents['origin'], StudioMessageKey>> = {
    automatic: studioKey('backups_origin_automatic'),
    before_restore: studioKey('backups_origin_before_restore'),
    command: studioKey('backups_origin_command'),
    manual: studioKey('backups_origin_manual'),
}

function originText({ uploaded, contents }: Backup, say: Say): string {
    if (uploaded) return say('backups_origin_uploaded')
    if (contents === null) return say('backups_unreadable')
    return contents.origin === 'manual' && contents.madeBy !== null
        ? say('backups_origin_person', { name: contents.madeBy })
        : say(origins[contents.origin])
}

/** Who made it, then its size, version and where it is kept. */
export function backupFacts(backup: Backup, say: Say, locale: MobileLocale): readonly string[] {
    const { size, contents, onServer, inBucket: copied } = backup
    return [
        originText(backup, say),
        [
            formatFileSize(size, locale),
            contents?.postdotVersion == null ? '' : `Postdot ${contents.postdotVersion}`,
        ]
            .filter(Boolean)
            .join('  '),
        ...(copied
            ? [
                  say(
                      onServer
                          ? studioKey('backups_place_both_label')
                          : studioKey('backups_place_bucket_label')
                  ),
              ]
            : []),
    ]
}

const events: Readonly<Record<string, StudioMessageKey>> = {
    'backup.created': studioKey('backups_history_created'),
    'backup.failed': studioKey('backups_history_failed'),
    'backup.deleted': studioKey('backups_history_deleted'),
    'backup.downloaded': studioKey('backups_history_downloaded'),
    'backup.uploaded': studioKey('backups_history_uploaded'),
    'backup.settings_changed': studioKey('backups_history_schedule'),
    'backup.bucket_changed': studioKey('backups_history_bucket_label'),
    'backup.bucket_removed': studioKey('backups_history_bucket_removed'),
    'restore.requested': studioKey('backups_history_restore_asked_label'),
    'restore.completed': studioKey('backups_history_restored'),
    'restore.failed': studioKey('backups_history_restore_failed'),
}
export const eventWord = (action: string, say: Say): string => {
    const word = events[action]
    return word === undefined ? action : say(word)
}

/** What a restore brings and takes away. What would be zero is left out, but for the first two. */
export function restoreFacts(
    { contents, accounts, changes }: BackupCheck,
    say: Say
): readonly (readonly [label: string, count: number])[] {
    const counts = contents?.counts
    const lines: readonly (readonly [string, number, boolean])[] = [
        [say('backups_fact_posts'), counts?.posts ?? 0, true],
        [
            accounts === 'lost'
                ? say('backups_fact_accounts_lost')
                : say('backups_fact_accounts_kept'),
            counts?.accounts ?? 0,
            true,
        ],
        [say('backups_fact_missing_media'), counts?.missingMediaFiles ?? 0, false],
        [say('backups_fact_created'), changes?.postsCreated ?? 0, false],
        [say('backups_fact_changed'), changes?.postsChanged ?? 0, false],
        [say('backups_fact_published'), changes?.postsPublished ?? 0, false],
    ]
    return lines
        .filter(([, count, always]) => always || count > 0)
        .map(([label, count]) => [label, count])
}

export type RestorePhase =
    | {
          readonly kind: 'working'
          readonly step: string
          readonly doneBytes: number
          readonly totalBytes: number
      }
    | { readonly kind: 'away'; readonly since: number }
    | { readonly kind: 'done' | 'failed' }

/**
 * Where a restore is, from whoever answers: the server that saves the present state, the one that
 * puts the backup in place, or the restored one, which no longer knows this session.
 */
export function restorePhase(
    answer: { readonly status: number; readonly body: unknown } | null,
    startedAt: number,
    previous: RestorePhase,
    now: number
): RestorePhase {
    const away: RestorePhase = previous.kind === 'away' ? previous : { kind: 'away', since: now }
    if (answer === null) return away
    if (answer.status === 401) return { kind: 'done' }
    const body = answer.body as
        | (Partial<Backups> & {
              readonly error?: { readonly code?: string }
              readonly progress?: Pick<BackupActivity, 'doneBytes' | 'totalBytes'> | null
          })
        | null
    if (body?.error?.code === 'restoring')
        return {
            kind: 'working',
            step: 'placing',
            doneBytes: body.progress?.doneBytes ?? 0,
            totalBytes: body.progress?.totalBytes ?? 0,
        }
    if (body === null || answer.status !== 200) return away
    if (body.activity?.kind === 'restore') {
        const { step, doneBytes, totalBytes } = body.activity
        return { kind: 'working', step, doneBytes, totalBytes }
    }
    // Still signed in and nothing runs: the present state is the one in place.
    return body.lastRestore?.succeeded === true && body.lastRestore.at >= startedAt
        ? { kind: 'done' }
        : { kind: 'failed' }
}
