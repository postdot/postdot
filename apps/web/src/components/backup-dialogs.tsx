import { Button } from '@postdot/ui/components/button'
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from '@postdot/ui/components/dialog'
import { Field, FieldDescription, FieldLabel } from '@postdot/ui/components/field'
import { Input } from '@postdot/ui/components/input'
import { toast } from '@postdot/ui/components/toast'
import { useQueryClient } from '@tanstack/react-query'
import { useRef, useState, type FormEvent, type ReactNode } from 'react'

import { BackupProgress } from '@/components/backup-progress'
import { api, type Backup, type BackupState } from '@/lib/api'
import { ApiError } from '@/lib/api-error'
import { backupDate, backupErrorText, refreshBackups, uploadBackup } from '@/lib/backups'
import { useLanguage } from '@/lib/i18n'
import * as m from '@/paraglide/messages.js'

/** The password of the person at the keyboard. Nothing to type for those who have none. */
export function PasswordField({
    confirmation,
    id,
    onChange,
    value,
}: {
    readonly confirmation: BackupState['confirmation']
    readonly id: string
    readonly onChange: (value: string) => void
    readonly value: string
}) {
    if (confirmation !== 'password') return null
    return (
        <Field>
            <FieldLabel htmlFor={id}>{m.backups_password_label()}</FieldLabel>
            <Input
                autoComplete="current-password"
                id={id}
                onChange={event => onChange(event.target.value)}
                type="password"
                value={value}
            />
        </Field>
    )
}

export function DialogError({ children }: { readonly children: ReactNode }) {
    return children ? (
        <p role="alert" className="text-sm text-state-failed">
            {children}
        </p>
    ) : null
}

export function DownloadBackupDialog({
    backup,
    confirmation,
    onClose,
}: {
    readonly backup: Backup
    readonly confirmation: BackupState['confirmation']
    readonly onClose: () => void
}) {
    const { locale } = useLanguage()
    const client = useQueryClient()
    const [password, setPassword] = useState('')
    const [pending, setPending] = useState(false)
    const [error, setError] = useState<string | null>(null)

    async function submit(event: FormEvent) {
        event.preventDefault()
        setPending(true)
        setError(null)
        try {
            const { url } = await api.createBackupDownload(backup.name, password || undefined)
            // The answer is a file: the browser keeps the page and saves it.
            window.location.assign(url)
            void refreshBackups(client)
            onClose()
        } catch (cause) {
            setError(backupErrorText(cause, locale))
            setPending(false)
        }
    }

    return (
        <Dialog open onOpenChange={open => (open || pending ? undefined : onClose())}>
            <DialogContent>
                <form className="space-y-4" noValidate onSubmit={event => void submit(event)}>
                    <DialogHeader className="pe-8">
                        <DialogTitle>{m.backups_download_title()}</DialogTitle>
                        <DialogDescription>{m.backups_download_description()}</DialogDescription>
                    </DialogHeader>
                    <PasswordField
                        confirmation={confirmation}
                        id="backup-download-password"
                        onChange={setPassword}
                        value={password}
                    />
                    <DialogError>{error}</DialogError>
                    <DialogFooter>
                        <Button
                            disabled={pending}
                            onClick={onClose}
                            size="sm"
                            type="button"
                            variant="outline">
                            {m.common_cancel()}
                        </Button>
                        <Button
                            aria-busy={pending}
                            disabled={pending || (confirmation === 'password' && password === '')}
                            size="sm"
                            type="submit">
                            {m.backups_download_action()}
                        </Button>
                    </DialogFooter>
                </form>
            </DialogContent>
        </Dialog>
    )
}

/** Asks before something that cannot be undone. */
export function ConfirmDialog({
    action,
    description,
    onClose,
    onConfirm,
    title,
}: {
    readonly action: string
    readonly description: string
    readonly onClose: () => void
    readonly onConfirm: () => Promise<void>
    readonly title: string
}) {
    const { locale } = useLanguage()
    const [pending, setPending] = useState(false)
    const [error, setError] = useState<string | null>(null)
    async function confirm() {
        setPending(true)
        setError(null)
        try {
            await onConfirm()
            onClose()
        } catch (cause) {
            setError(backupErrorText(cause, locale))
            setPending(false)
        }
    }
    return (
        <Dialog open onOpenChange={open => (open || pending ? undefined : onClose())}>
            <DialogContent>
                <DialogHeader className="pe-8">
                    <DialogTitle>{title}</DialogTitle>
                    <DialogDescription>{description}</DialogDescription>
                </DialogHeader>
                <DialogError>{error}</DialogError>
                <DialogFooter>
                    <Button
                        disabled={pending}
                        onClick={onClose}
                        size="sm"
                        type="button"
                        variant="outline">
                        {m.common_cancel()}
                    </Button>
                    <Button
                        aria-busy={pending}
                        disabled={pending}
                        onClick={() => void confirm()}
                        size="sm"
                        type="button"
                        variant="destructive">
                        {action}
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    )
}

export function DeleteBackupDialog({
    backup,
    onClose,
}: {
    readonly backup: Backup
    readonly onClose: () => void
}) {
    const { locale } = useLanguage()
    const client = useQueryClient()
    const date = backupDate(backup, locale)
    return (
        <ConfirmDialog
            action={m.common_delete()}
            description={
                backup.inBucket && backup.onServer
                    ? m.backups_delete_everywhere_description({ date })
                    : m.backups_delete_description({ date })
            }
            onClose={onClose}
            onConfirm={async () => {
                await api.deleteBackup(backup.name)
                await refreshBackups(client)
                toast.add({ title: m.backups_deleted(), type: 'success' })
            }}
            title={m.backups_delete_title()}
        />
    )
}

/** Brings a file from this device, then hands it to the check like any other backup. */
export function UploadBackupDialog({
    onClose,
    onUploaded,
}: {
    readonly onClose: () => void
    readonly onUploaded: (name: string) => void
}) {
    const { locale } = useLanguage()
    const client = useQueryClient()
    const input = useRef<HTMLInputElement>(null)
    const abort = useRef<AbortController | null>(null)
    const [file, setFile] = useState<File | null>(null)
    const [sentBytes, setSentBytes] = useState(0)
    const [error, setError] = useState<string | null>(null)

    async function send(chosen: File) {
        const controller = new AbortController()
        abort.current = controller
        setFile(chosen)
        setSentBytes(0)
        setError(null)
        try {
            const name = await uploadBackup(chosen, setSentBytes, controller.signal)
            await refreshBackups(client)
            onUploaded(name)
        } catch (cause) {
            if (controller.signal.aborted) return
            setFile(null)
            setError(
                cause instanceof ApiError && cause.status >= 400 && cause.status < 500
                    ? backupErrorText(cause, locale)
                    : m.backups_upload_failed()
            )
        }
    }
    function close() {
        abort.current?.abort()
        onClose()
    }

    return (
        <Dialog open onOpenChange={open => (open ? undefined : close())}>
            <DialogContent>
                <DialogHeader className="pe-8">
                    <DialogTitle>{m.backups_upload_open()}</DialogTitle>
                    <DialogDescription>{m.backups_upload_description()}</DialogDescription>
                </DialogHeader>
                {file === null ? null : (
                    <BackupProgress
                        doneBytes={sentBytes}
                        label={m.backups_upload_sending()}
                        totalBytes={file.size}
                    />
                )}
                <DialogError>{error}</DialogError>
                <input
                    ref={input}
                    accept=".tar,application/x-tar"
                    aria-label={m.backups_upload_choose()}
                    className="hidden"
                    onChange={event => {
                        const chosen = event.target.files?.[0]
                        event.target.value = ''
                        if (chosen) void send(chosen)
                    }}
                    type="file"
                />
                <DialogFooter>
                    <Button onClick={close} size="sm" type="button" variant="outline">
                        {m.common_cancel()}
                    </Button>
                    {file === null ? (
                        <Button onClick={() => input.current?.click()} size="sm" type="button">
                            {m.backups_upload_choose()}
                        </Button>
                    ) : null}
                </DialogFooter>
            </DialogContent>
        </Dialog>
    )
}

/** The server compares the two addresses the same way. */
const sameAddress = (one: string, other: string) =>
    one.replace(/\/$/, '').toLowerCase() === other.replace(/\/$/, '').toLowerCase()

export function BackupBucketDialog({
    confirmation,
    initial,
    onClose,
}: {
    readonly confirmation: BackupState['confirmation']
    readonly initial: BackupState['bucket']
    readonly onClose: () => void
}) {
    const { locale } = useLanguage()
    const client = useQueryClient()
    const [form, setForm] = useState({
        endpoint: initial?.endpoint ?? '',
        region: initial?.region ?? '',
        bucket: initial?.bucket ?? '',
        prefix: initial?.prefix ?? 'postdot-backups',
        accessKeyId: initial?.accessKeyId ?? '',
        secretAccessKey: '',
    })
    const [password, setPassword] = useState('')
    const [pending, setPending] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const change = (field: keyof typeof form) => (value: string) =>
        setForm(previous => ({ ...previous, [field]: value.trim() }))
    // The saved secret belongs to one address and one access key.
    const keepsSecret =
        initial?.hasSecret === true &&
        sameAddress(form.endpoint, initial.endpoint) &&
        form.accessKeyId === initial.accessKeyId
    const complete =
        form.bucket !== '' &&
        form.accessKeyId !== '' &&
        (form.secretAccessKey !== '' || keepsSecret) &&
        (confirmation !== 'password' || password !== '')

    async function submit(event: FormEvent) {
        event.preventDefault()
        setPending(true)
        setError(null)
        const { secretAccessKey, ...place } = form
        try {
            await api.saveBackupBucket({
                ...place,
                ...(secretAccessKey === '' ? {} : { secretAccessKey }),
                ...(password === '' ? {} : { password }),
            })
            await refreshBackups(client)
            toast.add({ title: m.backups_bucket_saved(), type: 'success' })
            onClose()
        } catch (cause) {
            setError(
                cause instanceof ApiError && cause.status === 422
                    ? m.api_invalid_input()
                    : backupErrorText(cause, locale)
            )
            setPending(false)
        }
    }

    return (
        <Dialog open onOpenChange={open => (open || pending ? undefined : onClose())}>
            <DialogContent>
                <form className="space-y-4" noValidate onSubmit={event => void submit(event)}>
                    <DialogHeader className="pe-8">
                        <DialogTitle>{m.backups_bucket_off()}</DialogTitle>
                        <DialogDescription>{m.backups_bucket_off_description()}</DialogDescription>
                    </DialogHeader>
                    <TextField
                        hint={m.backups_bucket_endpoint_hint()}
                        id="backup-bucket-endpoint"
                        label={m.backups_bucket_endpoint()}
                        onChange={change('endpoint')}
                        placeholder="https://s3.example.com"
                        value={form.endpoint}
                    />
                    <div className="grid gap-4 sm:grid-cols-2">
                        <TextField
                            id="backup-bucket-name"
                            label={m.backups_bucket_name()}
                            onChange={change('bucket')}
                            value={form.bucket}
                        />
                        <TextField
                            id="backup-bucket-region"
                            label={m.backups_bucket_region()}
                            onChange={change('region')}
                            placeholder="eu-west-3"
                            value={form.region}
                        />
                    </div>
                    <TextField
                        hint={m.backups_bucket_folder_hint()}
                        id="backup-bucket-folder"
                        label={m.backups_bucket_folder_label()}
                        onChange={change('prefix')}
                        value={form.prefix}
                    />
                    <div className="grid gap-4 sm:grid-cols-2">
                        <TextField
                            id="backup-bucket-key"
                            label={m.backups_bucket_access_key()}
                            onChange={change('accessKeyId')}
                            value={form.accessKeyId}
                        />
                        <TextField
                            id="backup-bucket-secret"
                            label={m.backups_bucket_secret()}
                            onChange={change('secretAccessKey')}
                            secret
                            value={form.secretAccessKey}
                            {...(keepsSecret ? { hint: m.backups_bucket_secret_saved() } : {})}
                        />
                    </div>
                    <PasswordField
                        confirmation={confirmation}
                        id="backup-bucket-password"
                        onChange={setPassword}
                        value={password}
                    />
                    <DialogError>{error}</DialogError>
                    <DialogFooter>
                        <Button
                            disabled={pending}
                            onClick={onClose}
                            size="sm"
                            type="button"
                            variant="outline">
                            {m.common_cancel()}
                        </Button>
                        <Button
                            aria-busy={pending}
                            disabled={pending || !complete}
                            size="sm"
                            type="submit">
                            {m.backups_bucket_save()}
                        </Button>
                    </DialogFooter>
                </form>
            </DialogContent>
        </Dialog>
    )
}

function TextField({
    hint,
    id,
    label,
    onChange,
    placeholder,
    secret = false,
    value,
}: {
    readonly hint?: string
    readonly id: string
    readonly label: string
    readonly onChange: (value: string) => void
    readonly placeholder?: string
    readonly secret?: boolean
    readonly value: string
}) {
    return (
        <Field>
            <FieldLabel htmlFor={id}>{label}</FieldLabel>
            <Input
                aria-describedby={hint ? `${id}-hint` : undefined}
                autoComplete={secret ? 'new-password' : 'off'}
                dir="ltr"
                id={id}
                onChange={event => onChange(event.target.value)}
                placeholder={placeholder}
                spellCheck={false}
                type={secret ? 'password' : 'text'}
                value={value}
            />
            {hint ? <FieldDescription id={`${id}-hint`}>{hint}</FieldDescription> : null}
        </Field>
    )
}
