import { Button } from '@postdot/ui/components/button'
import {
    Dialog,
    DialogClose,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
    DialogTrigger,
} from '@postdot/ui/components/dialog'
import { Field, FieldLabel } from '@postdot/ui/components/field'
import { IconButton } from '@postdot/ui/components/icon-button'
import { Input } from '@postdot/ui/components/input'
import { toast } from '@postdot/ui/components/toast'
import { CloseIcon } from '@solar-icons/react/linear/close'
import { DownloadMinimalisticIcon } from '@solar-icons/react/linear/download-minimalistic'
import { EyeIcon } from '@solar-icons/react/linear/eye'
import { EyeClosedIcon } from '@solar-icons/react/linear/eye-closed'
import { ShieldCheckIcon } from '@solar-icons/react/linear/shield-check'
import { ShieldKeyholeIcon } from '@solar-icons/react/linear/shield-keyhole'
import { useQuery } from '@tanstack/react-query'
import { useRouter } from '@tanstack/react-router'
import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { encode } from 'uqr'

import { CopyButton, CopyableSecretBox } from '@/components/secret-box'
import { SettingsRow } from '@/components/settings-layout'
import { api, ApiError } from '@/lib/api'
import { useDashboardGlobal } from '@/lib/dashboard-context'
import * as m from '@/paraglide/messages.js'

export function extractTotpSecret(totpURI: string): string {
    try {
        return new URL(totpURI).searchParams.get('secret') ?? ''
    } catch {
        return ''
    }
}

export function TotpQrCode({ value, label }: { readonly value: string; readonly label: string }) {
    const qr = useMemo(() => {
        const result = encode(value, { ecc: 'M', border: 2 })
        const segments: string[] = []
        for (let y = 0; y < result.size; y += 1) {
            const row = result.data[y]
            if (row === undefined) continue
            for (let x = 0; x < result.size; x += 1) {
                if (row[x]) segments.push(`M${x},${y}h1v1h-1z`)
            }
        }
        return { size: result.size, path: segments.join('') }
    }, [value])

    return (
        <div className="inline-flex rounded-md border border-border bg-white p-2">
            <svg
                aria-label={label}
                className="size-44"
                role="img"
                shapeRendering="crispEdges"
                viewBox={`0 0 ${qr.size} ${qr.size}`}>
                <rect fill="#ffffff" height={qr.size} width={qr.size} />
                <path d={qr.path} fill="#000000" />
            </svg>
        </div>
    )
}

export function BackupCodesPanel({
    codes,
    onDone,
    doneLabel,
}: {
    readonly codes: readonly string[]
    readonly onDone: () => void
    readonly doneLabel?: string
}) {
    function downloadCodes() {
        const content = [
            'Postdot backup codes',
            'Each code can be used once if you lose access to your authenticator app.',
            '',
            ...codes,
            '',
        ].join('\n')
        const blob = new Blob([content], { type: 'text/plain;charset=utf-8' })
        const url = URL.createObjectURL(blob)
        const link = document.createElement('a')
        link.href = url
        link.download = 'postdot-backup-codes.txt'
        document.body.append(link)
        link.click()
        link.remove()
        URL.revokeObjectURL(url)
    }

    return (
        <div className="grid gap-4">
            <p className="text-sm text-muted-foreground" role="status">
                {m.two_factor_backup_codes_warning()}
            </p>
            <ul
                aria-label={m.two_factor_backup_codes_title()}
                className="grid grid-cols-2 gap-2 rounded-md border border-border bg-muted p-3 font-mono text-sm">
                {codes.map(code => (
                    <li
                        key={code}
                        className="rounded bg-surface-raised px-2 py-1 text-center select-all">
                        {code}
                    </li>
                ))}
            </ul>
            <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap gap-2">
                    <CopyButton size="sm" text={codes.join('\n')} variant="outline" />
                    <Button onClick={downloadCodes} size="sm" type="button" variant="outline">
                        <DownloadMinimalisticIcon aria-hidden="true" />
                        {m.two_factor_backup_codes_download()}
                    </Button>
                </div>
                <Button onClick={onDone} size="sm" type="button">
                    {doneLabel ?? m.common_done()}
                </Button>
            </div>
        </div>
    )
}

export function TwoFactorSetupFlow({
    onComplete,
    onCancel,
    cancelLabel,
    onPendingChange,
    doneLabel,
}: {
    readonly onComplete: () => void
    readonly onCancel?: () => void
    readonly cancelLabel?: string
    readonly onPendingChange?: (pending: boolean) => void
    readonly doneLabel?: string
}) {
    const [stage, setStage] = useState<'password' | 'verify' | 'backup-codes'>('password')
    const [password, setPassword] = useState('')
    const [totpURI, setTotpURI] = useState('')
    const [backupCodes, setBackupCodes] = useState<readonly string[]>([])
    const [code, setCode] = useState('')
    const [pending, setPending] = useState(false)
    const [error, setError] = useState<string | null>(null)

    const setupKey = useMemo(() => extractTotpSecret(totpURI), [totpURI])

    // The setup key and backup codes are shown once: leaving or reloading
    // the page (including a back-forward-cache restore) restarts the flow
    // instead of reviving them.
    useEffect(() => {
        const clear = () => {
            setStage('password')
            setPassword('')
            setTotpURI('')
            setBackupCodes([])
            setCode('')
            setError(null)
            updatePending(false)
        }
        const onPageShow = (event: PageTransitionEvent) => {
            if (event.persisted) clear()
        }
        window.addEventListener('pagehide', clear)
        window.addEventListener('pageshow', onPageShow)
        return () => {
            window.removeEventListener('pagehide', clear)
            window.removeEventListener('pageshow', onPageShow)
        }
    }, [])

    function updatePending(next: boolean) {
        setPending(next)
        onPendingChange?.(next)
    }

    async function startSetup(event: FormEvent) {
        event.preventDefault()
        setError(null)
        if (password === '') {
            setError(m.account_password_required())
            return
        }
        updatePending(true)
        try {
            const result = await api.enableTwoFactor(password)
            setPassword('')
            setTotpURI(result.totpURI)
            setBackupCodes(result.backupCodes)
            setStage('verify')
        } catch (caught) {
            setError(
                caught instanceof ApiError && caught.code === 'INVALID_PASSWORD'
                    ? m.two_factor_error_password()
                    : m.two_factor_error_generic()
            )
        } finally {
            updatePending(false)
        }
    }

    async function confirmCode(event: FormEvent) {
        event.preventDefault()
        setError(null)
        if (code.length !== 6) {
            setError(m.two_factor_error_code())
            return
        }
        updatePending(true)
        try {
            await api.verifyTwoFactorCode(code)
            setCode('')
            setStage('backup-codes')
        } catch (caught) {
            setError(
                caught instanceof ApiError &&
                    (caught.code === 'INVALID_TWO_FACTOR_CODE' ||
                        caught.code === 'INVALID_CODE' ||
                        caught.status === 400 ||
                        caught.status === 401)
                    ? m.two_factor_error_code()
                    : m.two_factor_error_generic()
            )
        } finally {
            updatePending(false)
        }
    }

    if (stage === 'password') {
        return (
            <form
                aria-busy={pending}
                className="grid gap-4"
                noValidate
                onSubmit={event => void startSetup(event)}>
                <p className="text-sm text-muted-foreground">
                    {m.two_factor_setup_password_description()}
                </p>
                <SecretPasswordField
                    autoComplete="current-password"
                    disabled={pending}
                    id="two-factor-enable-password"
                    label={m.account_current_password()}
                    onChange={setPassword}
                    value={password}
                />
                {error ? (
                    <p className="text-sm text-state-failed" role="alert">
                        {error}
                    </p>
                ) : null}
                <div className="flex flex-wrap justify-end gap-2">
                    {onCancel ? (
                        <Button
                            disabled={pending}
                            onClick={onCancel}
                            size="sm"
                            type="button"
                            variant="outline">
                            {cancelLabel ?? m.common_cancel()}
                        </Button>
                    ) : null}
                    <Button disabled={pending} size="sm" type="submit">
                        {m.common_continue()}
                    </Button>
                </div>
            </form>
        )
    }

    if (stage === 'verify') {
        return (
            <form
                aria-busy={pending}
                className="grid gap-4"
                noValidate
                onSubmit={event => void confirmCode(event)}>
                <p className="text-sm text-muted-foreground">
                    {m.two_factor_setup_scan_description()}
                </p>
                <div className="flex justify-center">
                    <TotpQrCode label={m.two_factor_qr_alt()} value={totpURI} />
                </div>
                {setupKey ? (
                    <div className="grid gap-1.5">
                        <span className="text-xs font-medium text-muted-foreground">
                            {m.two_factor_setup_key_label()}
                        </span>
                        <CopyableSecretBox
                            boxClassName="flex flex-wrap gap-x-2"
                            buttonProps={{ size: 'sm', variant: 'ghost' }}
                            data-testid="two-factor-setup-key"
                            text={setupKey}>
                            {(setupKey.match(/.{1,4}/gu) ?? [setupKey]).map(group => (
                                <span key={group} className="whitespace-nowrap">
                                    {group}
                                </span>
                            ))}
                        </CopyableSecretBox>
                    </div>
                ) : null}
                <Field>
                    <FieldLabel htmlFor="two-factor-verify-code">
                        {m.two_factor_code_label()}
                    </FieldLabel>
                    <Input
                        autoComplete="one-time-code"
                        disabled={pending}
                        id="two-factor-verify-code"
                        inputMode="numeric"
                        maxLength={6}
                        onChange={event => {
                            setCode(event.target.value.replace(/\D/gu, '').slice(0, 6))
                            setError(null)
                        }}
                        placeholder="000000"
                        value={code}
                    />
                </Field>
                {error ? (
                    <p className="text-sm text-state-failed" role="alert">
                        {error}
                    </p>
                ) : null}
                <div className="flex flex-wrap justify-end gap-2">
                    {onCancel ? (
                        <Button
                            disabled={pending}
                            onClick={onCancel}
                            size="sm"
                            type="button"
                            variant="outline">
                            {cancelLabel ?? m.common_cancel()}
                        </Button>
                    ) : null}
                    <Button disabled={pending} size="sm" type="submit">
                        {m.two_factor_confirm_enable()}
                    </Button>
                </div>
            </form>
        )
    }

    return <BackupCodesPanel codes={backupCodes} doneLabel={doneLabel} onDone={onComplete} />
}

/** Row for the Security card in Personal settings. */
export function TwoFactorSettingsRow() {
    const { session } = useDashboardGlobal()
    const router = useRouter()
    const access = useQuery({ queryKey: ['instance-access'], queryFn: api.getInstanceAccess })
    const enabled = session.user.twoFactorEnabled === true

    async function handleUpdated(message: string) {
        toast.add({ title: message, type: 'success' })
        await router.invalidate()
    }

    return (
        <SettingsRow
            description={enabled ? m.two_factor_description_on() : m.two_factor_description_off()}
            icon={enabled ? <ShieldCheckIcon /> : <ShieldKeyholeIcon />}
            title={m.two_factor_title()}
            control={
                enabled ? (
                    <div className="flex flex-wrap justify-end gap-2">
                        <RegenerateBackupCodesDialog />
                        <DisableTwoFactorDialog
                            onDisabled={() => void handleUpdated(m.two_factor_disabled_notice())}
                            requiredByPolicy={access.data?.twoFactorRequired === true}
                        />
                    </div>
                ) : (
                    <EnableTwoFactorDialog
                        onEnabled={() => void handleUpdated(m.two_factor_enabled_notice())}
                    />
                )
            }
        />
    )
}

function EnableTwoFactorDialog({ onEnabled }: { readonly onEnabled: () => void }) {
    const [open, setOpen] = useState(false)
    const [pending, setPending] = useState(false)

    function handleComplete() {
        setOpen(false)
        onEnabled()
    }

    return (
        <Dialog
            onOpenChange={next => {
                if (pending) return
                setOpen(next)
            }}
            open={open}>
            <DialogTrigger render={<Button size="sm" variant="secondary" />}>
                {m.two_factor_turn_on()}
            </DialogTrigger>
            <DialogContent className="bg-surface-raised" showCloseButton={false}>
                {!pending ? (
                    <DialogClose
                        render={
                            <IconButton
                                label={m.common_close()}
                                className="absolute top-2 right-2"
                                size="icon-sm"
                                type="button"
                                variant="ghost"
                            />
                        }>
                        <CloseIcon aria-hidden="true" />
                    </DialogClose>
                ) : null}
                <DialogHeader>
                    <DialogTitle>{m.two_factor_setup_title()}</DialogTitle>
                </DialogHeader>
                {open ? (
                    <TwoFactorSetupFlow
                        onCancel={() => setOpen(false)}
                        onComplete={handleComplete}
                        onPendingChange={setPending}
                    />
                ) : null}
            </DialogContent>
        </Dialog>
    )
}

function RegenerateBackupCodesDialog() {
    const [open, setOpen] = useState(false)
    const [password, setPassword] = useState('')
    const [codes, setCodes] = useState<readonly string[] | null>(null)
    const [pending, setPending] = useState(false)
    const [error, setError] = useState<string | null>(null)

    // The new backup codes are shown once: leaving or reloading the page
    // (including a back-forward-cache restore) drops them for good.
    useEffect(() => {
        const clear = () => {
            setPassword('')
            setCodes(null)
            setError(null)
        }
        const onPageShow = (event: PageTransitionEvent) => {
            if (event.persisted) clear()
        }
        window.addEventListener('pagehide', clear)
        window.addEventListener('pageshow', onPageShow)
        return () => {
            window.removeEventListener('pagehide', clear)
            window.removeEventListener('pageshow', onPageShow)
        }
    }, [])

    function reset(nextOpen: boolean) {
        if (pending) return
        setOpen(nextOpen)
        setPassword('')
        setCodes(null)
        setError(null)
    }

    async function submit(event: FormEvent) {
        event.preventDefault()
        setError(null)
        if (password === '') {
            setError(m.account_password_required())
            return
        }
        setPending(true)
        try {
            const result = await api.generateTwoFactorBackupCodes(password)
            setPassword('')
            setCodes(result.backupCodes)
        } catch (caught) {
            setError(
                caught instanceof ApiError && caught.code === 'INVALID_PASSWORD'
                    ? m.two_factor_error_password()
                    : m.two_factor_error_generic()
            )
        } finally {
            setPending(false)
        }
    }

    return (
        <Dialog onOpenChange={reset} open={open}>
            <DialogTrigger render={<Button size="sm" variant="outline" />}>
                {m.two_factor_new_backup_codes()}
            </DialogTrigger>
            <DialogContent className="bg-surface-raised" showCloseButton={false}>
                {!pending ? (
                    <DialogClose
                        render={
                            <IconButton
                                label={m.common_close()}
                                className="absolute top-2 right-2"
                                size="icon-sm"
                                type="button"
                                variant="ghost"
                            />
                        }>
                        <CloseIcon aria-hidden="true" />
                    </DialogClose>
                ) : null}
                <DialogHeader className="pr-8">
                    <DialogTitle>
                        {codes ? m.two_factor_backup_codes_title() : m.two_factor_new_codes_title()}
                    </DialogTitle>
                    {!codes ? (
                        <DialogDescription>
                            {m.two_factor_new_codes_description()}
                        </DialogDescription>
                    ) : null}
                </DialogHeader>
                {codes ? (
                    <BackupCodesPanel codes={codes} onDone={() => reset(false)} />
                ) : (
                    <form
                        aria-busy={pending}
                        className="grid gap-4"
                        noValidate
                        onSubmit={event => void submit(event)}>
                        <SecretPasswordField
                            autoComplete="current-password"
                            disabled={pending}
                            id="two-factor-regenerate-password"
                            label={m.account_current_password()}
                            onChange={setPassword}
                            value={password}
                        />
                        {error ? (
                            <p className="text-sm text-state-failed" role="alert">
                                {error}
                            </p>
                        ) : null}
                        <DialogFooter>
                            <DialogClose
                                render={<Button size="sm" type="button" variant="outline" />}>
                                {m.common_cancel()}
                            </DialogClose>
                            <Button disabled={pending} size="sm" type="submit">
                                {m.two_factor_new_codes_submit()}
                            </Button>
                        </DialogFooter>
                    </form>
                )}
            </DialogContent>
        </Dialog>
    )
}

function DisableTwoFactorDialog({
    onDisabled,
    requiredByPolicy,
}: {
    readonly onDisabled: () => void
    readonly requiredByPolicy: boolean
}) {
    const [open, setOpen] = useState(false)
    const [password, setPassword] = useState('')
    const [pending, setPending] = useState(false)
    const [error, setError] = useState<string | null>(null)

    function reset(nextOpen: boolean) {
        if (pending) return
        setOpen(nextOpen)
        setPassword('')
        setError(null)
    }

    async function submit(event: FormEvent) {
        event.preventDefault()
        setError(null)
        if (password === '') {
            setError(m.account_password_required())
            return
        }
        setPending(true)
        try {
            await api.disableTwoFactor(password)
            setPassword('')
            setOpen(false)
            onDisabled()
        } catch (caught) {
            setError(
                caught instanceof ApiError && caught.code === 'INVALID_PASSWORD'
                    ? m.two_factor_error_password()
                    : m.two_factor_error_generic()
            )
        } finally {
            setPending(false)
        }
    }

    return (
        <Dialog onOpenChange={reset} open={open}>
            <DialogTrigger render={<Button size="sm" variant="outline" />}>
                {m.two_factor_turn_off()}
            </DialogTrigger>
            <DialogContent
                className="flex max-h-[calc(100dvh-2rem)] min-h-0 flex-col overflow-hidden bg-surface-raised sm:max-w-md"
                showCloseButton={false}>
                {!pending ? (
                    <DialogClose
                        render={
                            <IconButton
                                label={m.common_close()}
                                className="absolute top-2 right-2"
                                size="icon-sm"
                                type="button"
                                variant="ghost"
                            />
                        }>
                        <CloseIcon aria-hidden="true" />
                    </DialogClose>
                ) : null}
                <DialogHeader className="shrink-0 pr-8">
                    <DialogTitle>{m.two_factor_disable_title()}</DialogTitle>
                    <DialogDescription>{m.two_factor_disable_description()}</DialogDescription>
                </DialogHeader>
                <form
                    aria-busy={pending}
                    className="grid min-h-0 gap-4 overflow-y-auto overscroll-contain"
                    id="two-factor-disable-form"
                    noValidate
                    onSubmit={event => void submit(event)}>
                    {requiredByPolicy ? (
                        <p className="rounded-md border border-border bg-muted/60 px-3 py-2.5 text-sm text-foreground">
                            {m.two_factor_disable_required_note()}
                        </p>
                    ) : null}
                    <SecretPasswordField
                        autoComplete="current-password"
                        disabled={pending}
                        id="two-factor-disable-password"
                        label={m.account_current_password()}
                        onChange={setPassword}
                        value={password}
                    />
                    {error ? (
                        <p className="text-sm text-state-failed" role="alert">
                            {error}
                        </p>
                    ) : null}
                </form>
                <DialogFooter className="shrink-0">
                    <DialogClose render={<Button size="sm" type="button" variant="outline" />}>
                        {m.common_cancel()}
                    </DialogClose>
                    <Button
                        disabled={pending}
                        form="two-factor-disable-form"
                        size="sm"
                        type="submit"
                        variant="destructive">
                        {m.two_factor_turn_off()}
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    )
}

function SecretPasswordField({
    id,
    label,
    autoComplete,
    value,
    onChange,
    disabled,
}: {
    readonly id: string
    readonly label: string
    readonly autoComplete: string
    readonly value: string
    readonly onChange: (value: string) => void
    readonly disabled: boolean
}) {
    const [visible, setVisible] = useState(false)

    return (
        <Field>
            <FieldLabel htmlFor={id}>{label}</FieldLabel>
            <div className="relative">
                <Input
                    autoComplete={autoComplete}
                    className="pr-10"
                    disabled={disabled}
                    id={id}
                    onChange={event => onChange(event.target.value)}

                    type={visible ? 'text' : 'password'}
                    value={value}
                />
                <IconButton
                    label={visible ? m.auth_hide_password() : m.auth_show_password()}
                    aria-pressed={visible}
                    className="absolute top-1/2 right-1 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                    disabled={disabled}
                    onClick={() => setVisible(current => !current)}
                    size="icon-sm"
                    type="button"
                    variant="ghost">
                    {visible ? (
                        <EyeClosedIcon aria-hidden="true" />
                    ) : (
                        <EyeIcon aria-hidden="true" />
                    )}
                </IconButton>
            </div>
        </Field>
    )
}
