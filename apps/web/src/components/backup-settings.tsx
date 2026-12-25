import { Button } from '@postdot/ui/components/button'
import { Disclosure } from '@postdot/ui/components/disclosure'
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuTrigger,
} from '@postdot/ui/components/dropdown-menu'
import { IconButton } from '@postdot/ui/components/icon-button'
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from '@postdot/ui/components/select'
import { Switch } from '@postdot/ui/components/switch'
import { toast } from '@postdot/ui/components/toast'
import { CloudUploadIcon } from '@solar-icons/react/linear/cloud-upload'
import { DatabaseIcon } from '@solar-icons/react/linear/database'
import { MenuDotsIcon } from '@solar-icons/react/linear/menu-dots'
import { RestartIcon } from '@solar-icons/react/linear/restart'
import { useQueryClient } from '@tanstack/react-query'
import { useState, type FormEvent } from 'react'

import {
    BackupBucketDialog,
    ConfirmDialog,
    DeleteBackupDialog,
    DownloadBackupDialog,
    UploadBackupDialog,
} from '@/components/backup-dialogs'
import { BackupProgress } from '@/components/backup-progress'
import { RestoreBackupDialog } from '@/components/backup-restore-dialog'
import {
    SettingsCard,
    SettingsErrorState,
    SettingsLinkRow,
    SettingsLoadingState,
    SettingsRow,
    SettingsSection,
    SettingsStatusLine,
} from '@/components/settings-layout'
import { submitForm, UnsavedChangesBar } from '@/components/unsaved-changes-bar'
import { api, type Backup, type BackupSettings, type BackupState } from '@/lib/api'
import {
    backupBucketProblemText,
    backupDate,
    backupErrorText,
    backupFailureText,
    backupOriginText,
    backupStepText,
    refreshBackups,
    useBackupHistory,
    useBackups,
} from '@/lib/backups'
import { formatClockTime, formatViewerDateTime, getBrowserTimeZone } from '@/lib/date-time'
import { buildDocsUrl, DOCS_PATHS } from '@/lib/docs-links'
import { formatBytes, formatNumber } from '@/lib/format'
import { useLanguage } from '@/lib/i18n'
import * as m from '@/paraglide/messages.js'

const guideUrl = buildDocsUrl(DOCS_PATHS.backups)
/** A restore that ended this long ago is history, not news. */
const newsMs = 7 * 24 * 60 * 60 * 1_000

type Opened =
    | { readonly kind: 'download' | 'delete'; readonly backup: Backup }
    | {
          readonly kind: 'restore'
          readonly name: string
          readonly asked: boolean
          readonly error: string | null
      }
    | { readonly kind: 'upload' | 'bucket' | 'remove-bucket' }
    | null

export function BackupNowButton() {
    const { locale } = useLanguage()
    const client = useQueryClient()
    const { data } = useBackups()
    const [pending, setPending] = useState(false)
    if (!data?.available) return null
    async function start() {
        setPending(true)
        try {
            await api.createBackup()
        } catch (cause) {
            toast.add({ title: backupErrorText(cause, locale), type: 'error' })
        } finally {
            await refreshBackups(client)
            setPending(false)
        }
    }
    return (
        <Button
            aria-busy={pending}
            disabled={pending || data.activity !== null}
            onClick={() => void start()}
            type="button">
            {m.backups_create()}
        </Button>
    )
}

export function BackupSettingsSections() {
    const { locale } = useLanguage()
    const client = useQueryClient()
    const query = useBackups()
    const [opened, setOpened] = useState<Opened>(null)
    if (query.isPending) return <SettingsLoadingState label={m.common_loading()} rows={3} />
    if (query.data === undefined)
        return (
            <SettingsErrorState
                message={m.common_settings_load_error_message()}
                onRetry={() => void query.refetch()}
                retryLabel={m.common_retry()}
            />
        )
    const state = query.data
    if (!state.available)
        return (
            <SettingsCard>
                <SettingsLinkRow
                    description={m.backups_postgres_description()}
                    external
                    href={guideUrl}
                    icon={<DatabaseIcon />}
                    title={m.backups_postgres_title()}
                />
            </SettingsCard>
        )
    const close = () => setOpened(null)
    /** Reads the backup before anything is asked; the dialog shows how far that is. */
    async function restore(name: string) {
        const update = (change: { readonly asked: boolean; readonly error: string | null }) =>
            setOpened(current =>
                current?.kind === 'restore' && current.name === name
                    ? { ...current, ...change }
                    : current
            )
        setOpened({ kind: 'restore', name, asked: false, error: null })
        try {
            await api.checkBackup(name)
            await refreshBackups(client)
            update({ asked: true, error: null })
        } catch (cause) {
            update({ asked: false, error: backupErrorText(cause, locale) })
        }
    }
    return (
        <>
            <BackupNews state={state} />
            <SettingsSection
                action={
                    <Button
                        disabled={state.activity !== null}
                        onClick={() => setOpened({ kind: 'upload' })}
                        size="sm"
                        type="button"
                        variant="ghost">
                        {m.backups_upload_open()}
                    </Button>
                }
                id="backups-list"
                title={m.backups_list_title()}>
                <SettingsCard>
                    {state.activity === null || opened?.kind === 'restore' ? null : (
                        <div className="px-4 py-3">
                            <BackupProgress
                                doneBytes={state.activity.doneBytes}
                                label={backupStepText(state.activity.step)}
                                totalBytes={state.activity.totalBytes}
                            />
                        </div>
                    )}
                    {state.backups.length === 0 && state.activity === null ? (
                        <p className="px-4 py-6 text-center text-sm text-muted-foreground">
                            {m.backups_list_empty()}
                        </p>
                    ) : (
                        <ul>
                            {state.backups.map(backup => (
                                <BackupRow
                                    key={backup.name}
                                    backup={backup}
                                    busy={state.activity !== null}
                                    onOpen={setOpened}
                                    onRestore={name => void restore(name)}
                                />
                            ))}
                        </ul>
                    )}
                </SettingsCard>
                <div className="space-y-2">
                    {state.mediaInBucket ? (
                        <SettingsStatusLine>{m.backups_media_apart_note()}</SettingsStatusLine>
                    ) : null}
                    {state.bucket === null ? (
                        <SettingsStatusLine>{m.backups_same_disk_note()}</SettingsStatusLine>
                    ) : null}
                    <SettingsStatusLine>
                        {m.backups_key_note()}{' '}
                        <a
                            className="text-foreground underline underline-offset-2"
                            href={guideUrl}
                            rel="noreferrer"
                            target="_blank">
                            {m.backups_key_link()}
                        </a>
                    </SettingsStatusLine>
                </div>
            </SettingsSection>
            {state.settings === null ? null : (
                <BackupSchedule
                    nextAt={state.nextAutomaticAt}
                    saved={state.settings}
                    // A saved change starts the form again from what the server kept.
                    key={JSON.stringify(state.settings)}
                />
            )}
            <SettingsSection id="backups-bucket" title={m.backups_bucket_title()}>
                <SettingsCard>
                    <BucketRow bucket={state.bucket} onOpen={setOpened} />
                </SettingsCard>
                {state.bucket?.failure ? (
                    <SettingsStatusLine warning>
                        {backupBucketProblemText(state.bucket.failure)}
                    </SettingsStatusLine>
                ) : null}
            </SettingsSection>
            <BackupHistory />
            {opened?.kind === 'download' ? (
                <DownloadBackupDialog
                    backup={opened.backup}
                    confirmation={state.confirmation}
                    onClose={close}
                />
            ) : opened?.kind === 'delete' ? (
                <DeleteBackupDialog backup={opened.backup} onClose={close} />
            ) : opened?.kind === 'restore' ? (
                <RestoreBackupDialog
                    asked={opened.asked}
                    error={opened.error}
                    name={opened.name}
                    onClose={close}
                />
            ) : opened?.kind === 'upload' ? (
                <UploadBackupDialog onClose={close} onUploaded={name => void restore(name)} />
            ) : opened?.kind === 'bucket' ? (
                <BackupBucketDialog
                    confirmation={state.confirmation}
                    initial={state.bucket}
                    onClose={close}
                />
            ) : opened?.kind === 'remove-bucket' ? (
                <ConfirmDialog
                    action={m.backups_bucket_remove()}
                    description={m.backups_bucket_remove_description()}
                    onClose={close}
                    onConfirm={async () => {
                        await api.removeBackupBucket()
                        await refreshBackups(client)
                    }}
                    title={m.backups_bucket_remove()}
                />
            ) : null}
            <span className="sr-only" role="status">
                {state.activity === null
                    ? ''
                    : `${backupStepText(state.activity.step)} ${formatBytes(state.activity.totalBytes, locale)}`}
            </span>
        </>
    )
}

/** The one thing a person must know when they open the page, when there is one. */
function BackupNews({ state }: { readonly state: BackupState }) {
    const { locale } = useLanguage()
    const { failure, lastRestore } = state
    const restore =
        lastRestore !== null && Date.now() - lastRestore.at < newsMs ? lastRestore : null
    if (failure === null && restore === null) return null
    return (
        <div className="space-y-3">
            {failure === null ? null : (
                <SettingsErrorState
                    message={backupFailureText(failure, state.lastBackupAt, locale)}
                    title={m.backups_failure_title()}
                />
            )}
            {restore === null ? null : restore.succeeded ? (
                <SettingsStatusLine warning={restore.accounts === 'lost'}>
                    {m.backups_last_restore_done({
                        date: formatViewerDateTime(restore.backupCreatedAt ?? restore.at, locale),
                        at: formatViewerDateTime(restore.at, locale),
                    })}
                    {restore.accounts === 'lost'
                        ? ` ${m.backups_last_restore_accounts_label()}`
                        : ''}
                </SettingsStatusLine>
            ) : (
                <SettingsStatusLine warning>
                    {m.backups_last_restore_failed({
                        at: formatViewerDateTime(restore.at, locale),
                    })}
                </SettingsStatusLine>
            )}
        </div>
    )
}

function BackupRow({
    backup,
    busy,
    onOpen,
    onRestore,
}: {
    readonly backup: Backup
    readonly busy: boolean
    readonly onOpen: (opened: Opened) => void
    readonly onRestore: (name: string) => void
}) {
    const { locale } = useLanguage()
    const date = backupDate(backup, locale)
    const place = !backup.inBucket
        ? null
        : backup.onServer
          ? m.backups_place_both_label()
          : m.backups_place_bucket_label()
    const facts = [
        backupOriginText(backup),
        formatBytes(backup.size, locale),
        backup.contents?.postdotVersion ? `Postdot ${backup.contents.postdotVersion}` : null,
        place,
    ].filter(fact => fact !== null)
    return (
        <li>
            <SettingsRow
                className="flex-nowrap"
                control={
                    <div className="flex items-center gap-1">
                        {backup.contents === null ? null : (
                            <Button
                                disabled={busy}
                                onClick={() => onRestore(backup.name)}
                                size="sm"
                                type="button"
                                variant="outline">
                                {m.backups_restore_action()}
                            </Button>
                        )}
                        <DropdownMenu>
                            <DropdownMenuTrigger
                                render={
                                    <IconButton
                                        label={m.backups_actions_label({ date })}
                                        size="icon-sm"
                                        variant="ghost"
                                    />
                                }>
                                <MenuDotsIcon aria-hidden="true" />
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end">
                                <DropdownMenuItem
                                    onClick={() => onOpen({ kind: 'download', backup })}>
                                    {m.backups_download_action()}
                                </DropdownMenuItem>
                                <DropdownMenuItem
                                    disabled={busy}
                                    onClick={() => onOpen({ kind: 'delete', backup })}
                                    variant="destructive">
                                    {m.common_delete()}
                                </DropdownMenuItem>
                            </DropdownMenuContent>
                        </DropdownMenu>
                    </div>
                }
                description={
                    // Spacing separates the facts: no language needs a comma or a word for it.
                    <span className="flex flex-wrap gap-x-3">
                        {facts.map(fact => (
                            <bdi key={fact}>{fact} </bdi>
                        ))}
                    </span>
                }
                icon={
                    backup.contents?.origin === 'before_restore' ? (
                        <RestartIcon />
                    ) : (
                        <DatabaseIcon />
                    )
                }
                title={date}
            />
        </li>
    )
}

function BackupSchedule({
    nextAt,
    saved,
}: {
    readonly nextAt: number | null
    readonly saved: BackupSettings
}) {
    const { locale } = useLanguage()
    const client = useQueryClient()
    const [form, setForm] = useState(saved)
    const [pending, setPending] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const dirty = (['automatic', 'hour', 'keepCount'] as const).some(
        field => form[field] !== saved[field]
    )
    const hours = Array.from({ length: 24 }, (_, hour) => [
        String(hour),
        formatClockTime(`${String(hour).padStart(2, '0')}:00`, locale),
    ])
    const counts = ([7, 14, 30] as const).map(count => [String(count), formatNumber(count, locale)])

    async function submit(event: FormEvent) {
        event.preventDefault()
        setPending(true)
        setError(null)
        try {
            // The hour was read on this person's clock.
            await api.saveBackupSettings({ ...form, timeZone: getBrowserTimeZone() })
            await refreshBackups(client)
            toast.add({
                id: 'installation-settings-saved',
                title: m.backups_schedule_saved(),
                type: 'success',
            })
        } catch (cause) {
            setError(backupErrorText(cause, locale))
            setPending(false)
        }
    }

    return (
        <SettingsSection id="backups-schedule" title={m.backups_schedule_title()}>
            <form id="backups-schedule-form" noValidate onSubmit={event => void submit(event)}>
                <SettingsCard>
                    <SettingsRow
                        control={
                            <Switch
                                checked={form.automatic}
                                id="backups-automatic"
                                onCheckedChange={automatic =>
                                    setForm(previous => ({ ...previous, automatic }))
                                }
                            />
                        }
                        description={
                            nextAt !== null && form.automatic
                                ? m.backups_schedule_next({
                                      date: formatViewerDateTime(nextAt, locale),
                                  })
                                : undefined
                        }
                        htmlFor="backups-automatic"
                        title={m.backups_schedule_switch()}
                    />
                    {form.automatic ? (
                        <>
                            <SettingsRow
                                control={
                                    <ChoiceSelect
                                        id="backups-hour"
                                        items={hours}
                                        onChange={value =>
                                            setForm(previous => ({
                                                ...previous,
                                                hour: Number(value),
                                            }))
                                        }
                                        value={String(form.hour)}
                                    />
                                }
                                htmlFor="backups-hour"
                                title={m.backups_schedule_hour()}
                            />
                            <SettingsRow
                                control={
                                    <ChoiceSelect
                                        id="backups-keep"
                                        items={counts}
                                        onChange={value =>
                                            setForm(previous => ({
                                                ...previous,
                                                keepCount: Number(value) as 7 | 14 | 30,
                                            }))
                                        }
                                        value={String(form.keepCount)}
                                    />
                                }
                                description={m.backups_schedule_keep_description()}
                                htmlFor="backups-keep"
                                title={m.backups_schedule_keep()}
                            />
                        </>
                    ) : null}
                </SettingsCard>
                {dirty ? (
                    <UnsavedChangesBar
                        error={error}
                        message={m.common_unsaved_changes()}
                        onDiscard={() => {
                            setForm(saved)
                            setError(null)
                        }}
                        onSave={() => submitForm('backups-schedule-form')}
                        pending={pending}
                    />
                ) : null}
            </form>
        </SettingsSection>
    )
}

function ChoiceSelect({
    id,
    items,
    onChange,
    value,
}: {
    readonly id: string
    readonly items: readonly (readonly string[])[]
    readonly onChange: (value: string) => void
    readonly value: string
}) {
    return (
        <Select
            items={Object.fromEntries(items)}
            onValueChange={next => (next === null ? undefined : onChange(next))}
            value={value}>
            <SelectTrigger className="w-28 tabular-nums" id={id}>
                <SelectValue />
            </SelectTrigger>
            <SelectContent align="end">
                {items.map(([item, label]) => (
                    <SelectItem key={item} value={item!}>
                        {label}
                    </SelectItem>
                ))}
            </SelectContent>
        </Select>
    )
}

function BucketRow({
    bucket,
    onOpen,
}: {
    readonly bucket: BackupState['bucket']
    readonly onOpen: (opened: Opened) => void
}) {
    if (bucket === null)
        return (
            <SettingsRow
                control={
                    <Button
                        onClick={() => onOpen({ kind: 'bucket' })}
                        size="sm"
                        type="button"
                        variant="outline">
                        {m.backups_bucket_add()}
                    </Button>
                }
                description={m.backups_bucket_off_description()}
                icon={<CloudUploadIcon />}
                title={m.backups_bucket_off()}
            />
        )
    const place = [bucket.bucket, bucket.prefix].filter(Boolean).join('/')
    return (
        <SettingsRow
            className="flex-nowrap"
            control={
                <div className="flex items-center gap-1">
                    <Button
                        onClick={() => onOpen({ kind: 'bucket' })}
                        size="sm"
                        type="button"
                        variant="outline">
                        {m.backups_bucket_edit()}
                    </Button>
                    <DropdownMenu>
                        <DropdownMenuTrigger
                            render={
                                <IconButton
                                    label={m.backups_bucket_title()}
                                    size="icon-sm"
                                    variant="ghost"
                                />
                            }>
                            <MenuDotsIcon aria-hidden="true" />
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                            <DropdownMenuItem
                                onClick={() => onOpen({ kind: 'remove-bucket' })}
                                variant="destructive">
                                {m.backups_bucket_remove()}
                            </DropdownMenuItem>
                        </DropdownMenuContent>
                    </DropdownMenu>
                </div>
            }
            description={m.backups_bucket_on_description()}
            icon={<CloudUploadIcon />}
            title={
                <bdi className="break-all" dir="ltr">
                    {place}
                </bdi>
            }
        />
    )
}

function BackupHistory() {
    const { locale } = useLanguage()
    const [open, setOpen] = useState(false)
    const query = useBackupHistory(open)
    return (
        <Disclosure
            onToggle={event => setOpen(event.currentTarget.open)}
            summary={<span className="text-sm font-semibold">{m.backups_history_title()}</span>}>
            <div className="mt-3">
                {query.data === undefined ? (
                    query.isError ? (
                        <SettingsErrorState
                            message={m.common_settings_load_error_message()}
                            onRetry={() => void query.refetch()}
                            retryLabel={m.common_retry()}
                        />
                    ) : (
                        <SettingsLoadingState label={m.common_loading()} />
                    )
                ) : (
                    <SettingsCard>
                        <ul>
                            {query.data.events.map(event => (
                                <li key={event.id}>
                                    <SettingsRow
                                        control={
                                            <span className="text-xs text-muted-foreground">
                                                {event.by ?? m.backups_origin_automatic()}
                                            </span>
                                        }
                                        description={formatViewerDateTime(event.occurredAt, locale)}
                                        title={historyText(event.action)}
                                    />
                                </li>
                            ))}
                            {query.data.events.length === 0 ? (
                                <li className="px-4 py-3 text-sm text-muted-foreground">
                                    {m.backups_list_empty()}
                                </li>
                            ) : null}
                        </ul>
                    </SettingsCard>
                )}
            </div>
        </Disclosure>
    )
}

function historyText(action: string): string {
    switch (action) {
        case 'backup.created':
            return m.backups_history_created()
        case 'backup.failed':
            return m.backups_history_failed()
        case 'backup.deleted':
            return m.backups_history_deleted()
        case 'backup.downloaded':
            return m.backups_history_downloaded()
        case 'backup.uploaded':
            return m.backups_history_uploaded()
        case 'backup.settings_changed':
            return m.backups_history_schedule()
        case 'backup.bucket_changed':
            return m.backups_history_bucket_label()
        case 'backup.bucket_removed':
            return m.backups_history_bucket_removed()
        case 'restore.requested':
            return m.backups_history_restore_asked_label()
        case 'restore.completed':
            return m.backups_history_restored()
        case 'restore.failed':
            return m.backups_history_restore_failed()
        default:
            return action
    }
}
