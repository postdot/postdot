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
import { CameraIcon } from '@solar-icons/react/linear/camera'
import { CloseIcon } from '@solar-icons/react/linear/close'
import { EyeIcon } from '@solar-icons/react/linear/eye'
import { EyeClosedIcon } from '@solar-icons/react/linear/eye-closed'
import { KeyMinimalisticIcon } from '@solar-icons/react/linear/key-minimalistic'
import { Pen2Icon } from '@solar-icons/react/linear/pen-2'
import { UserIcon } from '@solar-icons/react/linear/user'
import { useRouter } from '@tanstack/react-router'
import { useEffect, useRef, useState, type FormEvent } from 'react'

import { useAssistantWorkspace } from '@/components/assistant-workspace-context'
import { UserAvatar } from '@/components/identity-visuals'
import { PasskeysSettingsRows } from '@/components/passkeys-settings'
import {
    SettingsPage,
    SettingsSection,
    SettingsCard,
    SettingsRow,
    useTransientStatus,
} from '@/components/settings-layout'
import { TwoFactorSettingsRow } from '@/components/two-factor-setup'
import { submitForm, UnsavedChangesBar } from '@/components/unsaved-changes-bar'
import { api, ApiError, formatApiError } from '@/lib/api'
import { useDashboardGlobal } from '@/lib/dashboard-context'
import { useLanguage } from '@/lib/i18n'
import * as m from '@/paraglide/messages.js'

export function UserAccountPage() {
    useLanguage()
    const { session } = useDashboardGlobal()
    const router = useRouter()
    const assistant = useAssistantWorkspace()
    const [clearOpen, setClearOpen] = useState(false)
    const [name, setName] = useState(session.user.name)
    // The session can refresh after the save; compare with what was saved last.
    const [savedName, setSavedName] = useState(session.user.name)
    const [pending, setPending] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const [notice, setNotice] = useTransientStatus()
    const fileInput = useRef<HTMLInputElement>(null)

    // Dismissing the photo chooser without a file leaves the page as it was:
    // clear the "choose a photo" prompt instead of leaving it hanging.
    useEffect(() => {
        const input = fileInput.current
        if (!input) return
        const onCancel = () => setNotice(null)
        input.addEventListener('cancel', onCancel)
        return () => input.removeEventListener('cancel', onCancel)
    }, [setNotice])

    async function update(action: () => Promise<unknown>, message: string) {
        setPending(true)
        setError(null)
        setNotice(null)
        try {
            await action()
            await router.invalidate()
            setNotice(message)
        } catch (caught) {
            setError(
                caught instanceof ApiError &&
                    (['avatar_format', 'avatar_size'].includes(caught.code) ||
                        caught.status === 413)
                    ? m.account_photo_format()
                    : formatApiError(caught)
            )
        } finally {
            setPending(false)
        }
    }

    return (
        <SettingsPage title={m.nav_preferences_account()}>
            <SettingsSection id="account-profile" title={m.account_profile()}>
                <SettingsCard>
                    <form
                        id="account-profile-form"
                        noValidate
                        aria-busy={pending}
                        onSubmit={(event: FormEvent) => {
                            event.preventDefault()
                            const next = name.trim()
                            if (next === '') {
                                setError(m.account_name_required())
                                return
                            }
                            void update(async () => {
                                await api.updateProfile(name)
                                setSavedName(next)
                            }, m.account_saved())
                        }}>
                        <SettingsRow
                            description={<span className="break-all">{session.user.email}</span>}
                            media={
                                <UserAvatar
                                    imageUrl={session.user.image}
                                    name={session.user.name}
                                    seed={session.user.id}
                                    size="lg"
                                />
                            }
                            title={session.user.name}
                            control={
                                <Button
                                    aria-label={m.account_change_photo()}
                                    disabled={pending}
                                    onClick={() => {
                                        setNotice(m.account_photo_choose())
                                        fileInput.current?.click()
                                    }}
                                    size="sm"
                                    type="button"
                                    variant="outline">
                                    <CameraIcon aria-hidden="true" />
                                    {m.account_change_photo()}
                                </Button>
                            }
                        />
                        <SettingsRow
                            title={m.account_name()}
                            htmlFor="account-name"
                            icon={<UserIcon />}
                            control={
                                <Input
                                    aria-invalid={name.trim() === ''}
                                    autoComplete="name"
                                    disabled={pending}
                                    id="account-name"
                                    maxLength={100}
                                    onChange={event => {
                                        setName(event.target.value)
                                        setNotice(null)
                                    }}
                                    value={name}
                                />
                            }
                        />
                        <input
                            accept="image/png,image/jpeg,image/webp"
                            aria-label={m.account_change_photo()}
                            className="sr-only"
                            disabled={pending}
                            onChange={event => {
                                const file = event.target.files?.[0]
                                event.target.value = ''
                                if (!file) return
                                if (file.size > 5 * 1024 * 1024) {
                                    setError(m.account_photo_format())
                                    return
                                }
                                void update(() => api.uploadAvatar(file), m.account_photo_saved())
                            }}
                            ref={fileInput}
                            tabIndex={-1}
                            type="file"
                        />
                        {session.user.image ? (
                            <div className="px-4 pb-3">
                                <Button
                                    disabled={pending}
                                    onClick={() =>
                                        void update(
                                            () => api.removeAvatar(),
                                            m.account_photo_removed()
                                        )
                                    }
                                    size="sm"
                                    type="button"
                                    variant="ghost">
                                    {m.account_remove_photo()}
                                </Button>
                            </div>
                        ) : null}
                        {error ? (
                            <p className="px-4 pb-3 text-sm text-state-failed" role="alert">
                                {error}
                            </p>
                        ) : null}
                        {notice ? (
                            <p className="px-4 pb-3 text-sm text-state-success" role="status">
                                {notice}
                            </p>
                        ) : null}
                    </form>
                </SettingsCard>
                {name.trim() !== savedName ? (
                    <UnsavedChangesBar
                        message={m.common_unsaved_changes()}
                        pending={pending}
                        onSave={() => submitForm('account-profile-form')}
                        onDiscard={() => {
                            setName(savedName)
                            setError(null)
                        }}
                    />
                ) : null}
            </SettingsSection>
            <SettingsSection id="account-security" title={m.account_security()}>
                <SettingsCard>
                    <SettingsRow
                        icon={<KeyMinimalisticIcon />}
                        title={m.account_change_password()}
                        control={<PasswordChangeDialog />}
                    />
                    <TwoFactorSettingsRow />
                    <PasskeysSettingsRows />
                </SettingsCard>
            </SettingsSection>
            {assistant.hasHistory ? (
                <SettingsSection id="account-assistant" title={m.assistant_title()}>
                    <SettingsCard>
                        <SettingsRow
                            title={m.assistant_clear_all()}
                            control={
                                <Dialog open={clearOpen} onOpenChange={setClearOpen}>
                                    <DialogTrigger
                                        render={
                                            <Button variant="outline">{m.common_delete()}</Button>
                                        }
                                    />
                                    <DialogContent>
                                        <DialogHeader>
                                            <DialogTitle>{m.assistant_clear_all()}</DialogTitle>
                                            <DialogDescription>
                                                {m.assistant_clear_all_description()}
                                            </DialogDescription>
                                        </DialogHeader>
                                        {error ? (
                                            <p
                                                role="alert"
                                                className="text-sm text-destructive-foreground">
                                                {error}
                                            </p>
                                        ) : null}
                                        <DialogFooter>
                                            <DialogClose
                                                render={
                                                    <Button variant="outline">
                                                        {m.common_cancel()}
                                                    </Button>
                                                }
                                            />
                                            <Button
                                                variant="destructive"
                                                disabled={pending}
                                                onClick={() =>
                                                    void update(async () => {
                                                        await assistant.clearHistory()
                                                        setClearOpen(false)
                                                    }, m.assistant_history_cleared())
                                                }>
                                                {m.common_delete()}
                                            </Button>
                                        </DialogFooter>
                                    </DialogContent>
                                </Dialog>
                            }
                        />
                    </SettingsCard>
                </SettingsSection>
            ) : null}
        </SettingsPage>
    )
}

function PasswordChangeDialog() {
    const [open, setOpen] = useState(false)
    const [currentPassword, setCurrentPassword] = useState('')
    const [newPassword, setNewPassword] = useState('')
    const [confirmation, setConfirmation] = useState('')
    const [pending, setPending] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const [complete, setComplete] = useState(false)

    async function submit(event: FormEvent) {
        event.preventDefault()
        setError(null)
        if (currentPassword === '' || newPassword === '' || confirmation === '') {
            setError(m.account_password_required())
            return
        }
        if (newPassword !== confirmation) {
            setError(m.auth_password_reset_mismatch())
            return
        }
        if (newPassword.length < 8) {
            setError(m.account_password_failed())
            return
        }
        setPending(true)
        try {
            await api.changePassword(currentPassword, newPassword)
            setCurrentPassword('')
            setNewPassword('')
            setConfirmation('')
            setOpen(false)
            setComplete(true)
        } catch (caught) {
            setError(
                caught instanceof ApiError && caught.code === 'INVALID_PASSWORD'
                    ? m.account_password_invalid()
                    : m.account_password_failed()
            )
        } finally {
            setPending(false)
        }
    }

    return (
        <div className="text-end">
            <Dialog
                onOpenChange={next => {
                    if (pending) return
                    setOpen(next)
                    setError(null)
                    setCurrentPassword('')
                    setNewPassword('')
                    setConfirmation('')
                }}
                open={open}>
                <DialogTrigger
                    render={
                        <Button
                            aria-label={m.account_change_password()}
                            size="icon-sm"
                            type="button"
                            variant="outline"
                        />
                    }>
                    <Pen2Icon aria-hidden="true" />
                </DialogTrigger>
                <DialogContent
                    aria-describedby="account-password-consequence"
                    showCloseButton={false}>
                    {!pending ? (
                        <DialogClose
                            render={
                                <IconButton
                                    type="button"
                                    variant="ghost"
                                    size="icon-sm"
                                    label={m.common_close()}
                                    className="absolute top-2 end-2"
                                />
                            }>
                            <CloseIcon aria-hidden="true" />
                        </DialogClose>
                    ) : null}
                    <DialogHeader>
                        <DialogTitle>{m.account_change_password()}</DialogTitle>
                        <DialogDescription id="account-password-consequence">
                            {m.account_password_consequence()}
                        </DialogDescription>
                    </DialogHeader>
                    <form
                        aria-busy={pending}
                        className="grid gap-4"
                        noValidate
                        onSubmit={event => void submit(event)}>
                        <AccountPasswordField
                            id="account-current-password"
                            label={m.account_current_password()}
                            autoComplete="current-password"
                            value={currentPassword}
                            onChange={setCurrentPassword}
                            disabled={pending}
                        />
                        <AccountPasswordField
                            id="account-new-password"
                            label={m.account_new_password()}
                            autoComplete="new-password"
                            value={newPassword}
                            onChange={setNewPassword}
                            disabled={pending}
                        />
                        <AccountPasswordField
                            id="account-confirm-password"
                            label={m.account_confirm_password()}
                            autoComplete="new-password"
                            value={confirmation}
                            onChange={setConfirmation}
                            disabled={pending}
                        />
                        {error ? (
                            <p className="text-sm text-state-failed" role="alert">
                                {error}
                            </p>
                        ) : null}
                        <DialogFooter className="bg-transparent">
                            <DialogClose
                                render={
                                    <Button disabled={pending} type="button" variant="ghost" />
                                }>
                                {m.common_cancel()}
                            </DialogClose>
                            <Button disabled={pending} type="submit">
                                {m.common_save()}
                            </Button>
                        </DialogFooter>
                    </form>
                </DialogContent>
            </Dialog>
            {complete ? (
                <p className="mt-2 text-sm text-state-success" role="status">
                    {m.account_password_changed()}
                </p>
            ) : null}
        </div>
    )
}

function AccountPasswordField({
    id,
    label,
    autoComplete,
    value,
    onChange,
    disabled,
}: {
    readonly id: string
    readonly label: string
    readonly autoComplete: 'current-password' | 'new-password'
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
                    id={id}
                    autoComplete={autoComplete}
                    value={value}
                    onChange={event => onChange(event.target.value)}
                    type={visible ? 'text' : 'password'}
                    disabled={disabled}
                    className="pe-10"
                />
                <IconButton
                    type="button"
                    variant="ghost"
                    size="icon"
                    disabled={disabled}
                    aria-controls={id}
                    aria-pressed={visible}
                    label={`${visible ? m.auth_hide_password() : m.auth_show_password()}: ${label}`}
                    className="absolute top-1 end-1 z-10 text-muted-foreground"
                    onClick={() => setVisible(current => !current)}>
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
