import { Button } from '@postdot/ui/components/button'
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from '@postdot/ui/components/dialog'
import { Field, FieldLabel } from '@postdot/ui/components/field'
import { Input } from '@postdot/ui/components/input'
import { useQueryClient } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { useState, type FormEvent } from 'react'

import { DialogError, PasswordField } from '@/components/backup-dialogs'
import { BackupProgress } from '@/components/backup-progress'
import { SettingsStatusLine } from '@/components/settings-layout'
import { api, type BackupState } from '@/lib/api'
import {
    backupErrorText,
    backupProblemText,
    backupStepText,
    refreshBackups,
    useBackups,
} from '@/lib/backups'
import { formatViewerDateTime } from '@/lib/date-time'
import { formatNumber } from '@/lib/format'
import { useLanguage } from '@/lib/i18n'
import * as m from '@/paraglide/messages.js'

type Check = NonNullable<BackupState['check']>

/**
 * Reads the backup first, then says what a restore brings and what it takes away, and only
 * then asks (SPEC-029). Closing it at any time leaves everything as it was.
 */
export function RestoreBackupDialog({
    asked,
    error,
    name,
    onClose,
}: {
    /** The server took the request: what it says of this backup is about this time. */
    readonly asked: boolean
    /** Why it did not. */
    readonly error: string | null
    readonly name: string
    readonly onClose: () => void
}) {
    const { locale } = useLanguage()
    const client = useQueryClient()
    const state = useBackups().data
    const running = state?.activity?.kind === 'check' ? state.activity : null
    const check = asked && running === null && state?.check?.name === name ? state.check : null

    function close() {
        void api
            .forgetBackupCheck()
            .catch(() => {})
            .then(() => refreshBackups(client))
        onClose()
    }

    return (
        <Dialog open onOpenChange={open => (open ? undefined : close())}>
            <DialogContent>
                {check !== null && check.problem === null && state !== undefined ? (
                    <ConfirmRestore check={check} onCancel={close} state={state} />
                ) : (
                    <>
                        <DialogHeader className="pe-8">
                            <DialogTitle>
                                {check !== null || error !== null
                                    ? m.backups_refused_title()
                                    : m.backups_step_checking()}
                            </DialogTitle>
                            <DialogDescription>
                                {check !== null || error !== null
                                    ? m.backups_refused_description()
                                    : m.backups_check_description()}
                            </DialogDescription>
                        </DialogHeader>
                        {check?.problem ? (
                            <DialogError>{backupProblemText(check.problem, locale)}</DialogError>
                        ) : error !== null ? (
                            <DialogError>{error}</DialogError>
                        ) : (
                            <BackupProgress
                                doneBytes={running?.doneBytes ?? 0}
                                label={backupStepText(running?.step ?? 'preparing')}
                                totalBytes={running?.totalBytes ?? 0}
                            />
                        )}
                        <DialogFooter>
                            <Button onClick={close} size="sm" type="button" variant="outline">
                                {check === null && error === null
                                    ? m.common_cancel()
                                    : m.common_close()}
                            </Button>
                        </DialogFooter>
                    </>
                )}
            </DialogContent>
        </Dialog>
    )
}

function ConfirmRestore({
    check,
    onCancel,
    state,
}: {
    readonly check: Check
    readonly onCancel: () => void
    readonly state: BackupState
}) {
    const { locale } = useLanguage()
    const navigate = useNavigate()
    const [address, setAddress] = useState('')
    const [password, setPassword] = useState('')
    const [pending, setPending] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const date = formatViewerDateTime(check.createdAt ?? check.checkedAt, locale)
    const held = check.contents?.counts
    const facts: readonly (readonly [label: string, count: number, always: boolean])[] = [
        [m.backups_fact_posts(), held?.posts ?? 0, true],
        [
            check.accounts === 'lost'
                ? m.backups_fact_accounts_lost()
                : m.backups_fact_accounts_kept(),
            held?.accounts ?? 0,
            true,
        ],
        [m.backups_fact_missing_media(), held?.missingMediaFiles ?? 0, false],
        [m.backups_fact_created(), check.changes?.postsCreated ?? 0, false],
        [m.backups_fact_changed(), check.changes?.postsChanged ?? 0, false],
        [m.backups_fact_published(), check.changes?.postsPublished ?? 0, false],
    ]

    async function submit(event: FormEvent) {
        event.preventDefault()
        setPending(true)
        setError(null)
        try {
            const started = await api.restoreBackup({
                checkId: check.id,
                address,
                password: password || undefined,
            })
            // Outside the dashboard, which has nobody to talk to while the server is away.
            await navigate({
                to: '/restoring',
                search: { since: started.startedAt, restart: state.restart },
            })
        } catch (cause) {
            setError(backupErrorText(cause, locale))
            setPending(false)
        }
    }

    return (
        <form className="space-y-4" noValidate onSubmit={event => void submit(event)}>
            <DialogHeader className="pe-8">
                <DialogTitle>{m.backups_restore_title({ date })}</DialogTitle>
                <DialogDescription>{m.backups_restore_warning()}</DialogDescription>
            </DialogHeader>
            <dl className="space-y-1.5 rounded-md bg-surface-inset p-3 text-sm">
                {facts
                    .filter(([, count, always]) => always || count > 0)
                    .map(([label, count]) => (
                        <div key={label} className="flex justify-between gap-4">
                            <dt className="text-muted-foreground">{label}</dt>
                            <dd className="font-medium tabular-nums">
                                {formatNumber(count, locale)}
                            </dd>
                        </div>
                    ))}
            </dl>
            <div className="space-y-2">
                {check.accounts === 'lost' ? (
                    <SettingsStatusLine warning>
                        {m.backups_restore_accounts_lost()}
                    </SettingsStatusLine>
                ) : null}
                <SettingsStatusLine>{m.backups_restore_after()}</SettingsStatusLine>
                {state.restart === 'nobody' ? (
                    <SettingsStatusLine warning>{m.backups_restore_nobody()}</SettingsStatusLine>
                ) : null}
            </div>
            <Field>
                <FieldLabel htmlFor="backup-restore-address">
                    {m.backups_restore_address_label({ address: `\u2068${state.address}\u2069` })}
                </FieldLabel>
                <Input
                    autoComplete="off"
                    dir="ltr"
                    id="backup-restore-address"
                    onChange={event => setAddress(event.target.value)}
                    spellCheck={false}
                    value={address}
                />
            </Field>
            <PasswordField
                confirmation={state.confirmation}
                id="backup-restore-password"
                onChange={setPassword}
                value={password}
            />
            <DialogError>{error}</DialogError>
            <DialogFooter>
                <Button
                    disabled={pending}
                    onClick={onCancel}
                    size="sm"
                    type="button"
                    variant="outline">
                    {m.common_cancel()}
                </Button>
                <Button
                    aria-busy={pending}
                    disabled={
                        pending ||
                        address.trim() === '' ||
                        (state.confirmation === 'password' && password === '')
                    }
                    size="sm"
                    type="submit"
                    variant="destructive">
                    {m.backups_restore_submit()}
                </Button>
            </DialogFooter>
        </form>
    )
}
