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
import { Switch } from '@postdot/ui/components/switch'
import { LetterIcon } from '@solar-icons/react/linear/letter'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useState, type FormEvent } from 'react'

import {
    SettingsCard,
    SettingsErrorState,
    SettingsLoadingState,
    SettingsRow,
    SettingsSection,
    SettingsStatusLine,
    useTransientStatus,
} from '@/components/settings-layout'
import { submitForm, UnsavedChangesBar } from '@/components/unsaved-changes-bar'
import { api, type EmailSettings, type EmailSettingsInput, type EmailTestReason } from '@/lib/api'
import * as m from '@/paraglide/messages.js'

export function EmailSettingsForm() {
    const client = useQueryClient()
    const query = useQuery({
        queryKey: ['installation-email-settings'],
        queryFn: api.getEmailSettings,
    })
    if (query.isPending) return <SettingsLoadingState label={m.common_loading()} />
    if (query.isError)
        return (
            <SettingsErrorState
                message={m.common_settings_load_error_message()}
                onRetry={() => void query.refetch()}
                retryLabel={m.common_retry()}
            />
        )
    return (
        <EmailSettingsFields
            initial={query.data}
            onSaved={value => {
                client.setQueryData(['installation-email-settings'], value)
                void client.invalidateQueries({ queryKey: ['email-alerts'] })
            }}
        />
    )
}

function EmailSettingsFields({
    initial,
    onSaved,
}: {
    initial: EmailSettings
    onSaved: (value: EmailSettings) => void
}) {
    const [form, setForm] = useState<EmailSettingsInput>(() => ({
        enabled: initial.enabled,
        host: initial.host,
        port: initial.port,
        secure: initial.secure,
        from: initial.from,
        username: initial.username,
    }))
    const [saved, setSaved] = useState(initial)
    const [dirty, setDirty] = useState(false)
    const [pending, setPending] = useState<'save' | 'test' | null>(null)
    const [notice, setNotice] = useTransientStatus()
    const [error, setError] = useState<string | null>(null)
    const [saveError, setSaveError] = useState<string | null>(null)
    // The saved password belongs to one server and one user name.
    const keepsPassword =
        saved.hasPassword &&
        form.host.trim().toLowerCase() === saved.host.trim().toLowerCase() &&
        form.username === saved.username
    const [disableConfirmOpen, setDisableConfirmOpen] = useState(false)
    function update(patch: Partial<EmailSettingsInput>) {
        setForm(previous => ({ ...previous, ...patch }))
        setDirty(true)
        setNotice(null)
        setError(null)
        setSaveError(null)
    }
    function save(event: FormEvent) {
        event.preventDefault()
        if (saved.enabled && !form.enabled) {
            setDisableConfirmOpen(true)
            return
        }
        void commitSave()
    }
    async function commitSave() {
        setPending('save')
        setError(null)
        setSaveError(null)
        setNotice(null)
        try {
            const value = await api.saveEmailSettings(form)
            setSaved(value)
            onSaved(value)
            setForm(previous => ({ ...previous, password: undefined }))
            setDirty(false)
            setDisableConfirmOpen(false)
            setNotice(m.smtp_saved())
        } catch {
            setDisableConfirmOpen(false)
            setSaveError(m.smtp_save_failed())
        } finally {
            setPending(null)
        }
    }
    async function test() {
        setPending('test')
        setNotice(null)
        setError(null)
        try {
            const outcome = await api.testEmailSettings()
            if (outcome.accepted) setNotice(m.smtp_test_accepted())
            else
                setError(
                    outcome.serverReply === undefined
                        ? smtpTestFailure(outcome.reason)
                        : m.smtp_test_failed_reply({
                              reason: smtpTestFailure(outcome.reason),
                              reply: outcome.serverReply,
                          })
                )
        } catch {
            setError(m.smtp_test_failed())
        } finally {
            setPending(null)
        }
    }
    return (
        <SettingsSection info={m.smtp_description()} id="smtp-title" title={m.smtp_title()}>
            {saved.source === 'deployment' ? (
                <SettingsStatusLine>{m.smtp_deployment()}</SettingsStatusLine>
            ) : null}
            <form id="email-settings-form" className="space-y-4" noValidate onSubmit={save}>
                <SettingsCard>
                    <fieldset disabled={pending !== null}>
                        <SettingsRow
                            control={
                                <Switch
                                    id="smtp-enabled"
                                    checked={form.enabled}
                                    onCheckedChange={enabled => update({ enabled })}
                                />
                            }
                            htmlFor="smtp-enabled"
                            icon={<LetterIcon />}
                            title={m.smtp_enabled()}
                        />
                        {form.enabled ? (
                            <div className="space-y-5 border-t border-border p-4">
                                <div className="grid gap-4 page-sm:grid-cols-[1fr_7rem]">
                                    <Field>
                                        <FieldLabel htmlFor="smtp-host">{m.smtp_host()}</FieldLabel>
                                        <Input
                                            dir="ltr"
                                            id="smtp-host"
                                            value={form.host}
                                            onChange={event => update({ host: event.target.value })}
                                            autoComplete="off"
                                            placeholder="smtp.example.com"
                                        />
                                    </Field>
                                    <Field>
                                        <FieldLabel htmlFor="smtp-port">{m.smtp_port()}</FieldLabel>
                                        <Input
                                            id="smtp-port"
                                            type="number"
                                            min={1}
                                            max={65535}
                                            value={form.port}
                                            onChange={event =>
                                                update({ port: Number(event.target.value) })
                                            }
                                        />
                                    </Field>
                                </div>
                                <Field>
                                    <FieldLabel htmlFor="smtp-from">{m.smtp_from()}</FieldLabel>
                                    <Input
                                        id="smtp-from"
                                        type="email"
                                        value={form.from}
                                        onChange={event => update({ from: event.target.value })}
                                        autoComplete="off"
                                    />
                                </Field>
                                <div className="grid gap-4 page-sm:grid-cols-2">
                                    <Field>
                                        <FieldLabel htmlFor="smtp-user">
                                            {m.smtp_username()}
                                        </FieldLabel>
                                        <Input
                                            id="smtp-user"
                                            value={form.username}
                                            onChange={event =>
                                                update({ username: event.target.value })
                                            }
                                            autoComplete="off"
                                        />
                                    </Field>
                                    <Field>
                                        <FieldLabel htmlFor="smtp-password">
                                            {m.smtp_password()}
                                        </FieldLabel>
                                        <Input
                                            id="smtp-password"
                                            type="password"
                                            value={form.password ?? ''}
                                            onChange={event =>
                                                update({
                                                    password: event.target.value || undefined,
                                                })
                                            }
                                            autoComplete="new-password"
                                            required={
                                                form.username !== '' &&
                                                saved.hasPassword &&
                                                !keepsPassword
                                            }
                                            placeholder={
                                                keepsPassword ? m.smtp_password_saved() : undefined
                                            }
                                        />
                                    </Field>
                                </div>
                                {saved.hasPassword && (
                                    <Button
                                        type="button"
                                        variant="ghost"
                                        size="sm"
                                        onClick={() => update({ password: null, username: '' })}>
                                        {m.smtp_clear_password()}
                                    </Button>
                                )}
                            </div>
                        ) : null}
                        {form.enabled ? (
                            <SettingsRow
                                control={
                                    <Switch
                                        id="smtp-secure"
                                        checked={form.secure}
                                        onCheckedChange={secure => update({ secure })}
                                    />
                                }
                                description={m.smtp_secure_hint()}
                                htmlFor="smtp-secure"
                                title={m.smtp_secure()}
                            />
                        ) : null}
                    </fieldset>
                </SettingsCard>
                {form.enabled ? (
                    <p className="text-sm text-muted-foreground">{m.smtp_save_hint()}</p>
                ) : null}
                {error && (
                    <p role="alert" className="text-sm text-destructive-foreground">
                        {error}
                    </p>
                )}
                {notice && (
                    <p role="status" className="text-sm">
                        {notice}
                    </p>
                )}
                {/* With delivery off and nothing changed there is nothing to save or test. */}
                {form.enabled || dirty ? (
                    <div className="flex flex-wrap gap-3">
                        <Button
                            type="button"
                            variant="outline"
                            disabled={pending !== null || dirty || !saved.enabled}
                            aria-busy={pending === 'test'}
                            onClick={() => void test()}>
                            {m.smtp_test()}
                        </Button>
                    </div>
                ) : null}
            </form>
            {dirty ? (
                <UnsavedChangesBar
                    error={saveError}
                    message={m.common_unsaved_changes()}
                    pending={pending !== null}
                    onSave={() => submitForm('email-settings-form')}
                    onDiscard={() => {
                        setForm({
                            enabled: saved.enabled,
                            host: saved.host,
                            port: saved.port,
                            secure: saved.secure,
                            from: saved.from,
                            username: saved.username,
                        })
                        setDirty(false)
                        setError(null)
                        setSaveError(null)
                    }}
                />
            ) : null}
            <Dialog
                open={disableConfirmOpen}
                onOpenChange={open => {
                    if (!open && pending === null) setDisableConfirmOpen(false)
                }}>
                <DialogContent>
                    <DialogHeader className="pe-8">
                        <DialogTitle>{m.smtp_disable_confirm_title()}</DialogTitle>
                        <DialogDescription>
                            {m.smtp_disable_confirm_description()}
                        </DialogDescription>
                    </DialogHeader>
                    <DialogFooter>
                        <Button
                            disabled={pending !== null}
                            onClick={() => setDisableConfirmOpen(false)}
                            size="sm"
                            type="button"
                            variant="outline">
                            {m.common_cancel()}
                        </Button>
                        <Button
                            disabled={pending !== null}
                            onClick={() => void commitSave()}
                            size="sm"
                            type="button"
                            variant="destructive">
                            {m.smtp_disable_confirm_submit()}
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>
        </SettingsSection>
    )
}

function smtpTestFailure(reason: EmailTestReason): string {
    switch (reason) {
        case 'no_recipient':
            return m.smtp_test_no_recipient()
        case 'dns':
            return m.smtp_test_dns()
        case 'refused':
            return m.smtp_test_refused()
        case 'timeout':
            return m.smtp_test_timeout()
        case 'tls':
            return m.smtp_test_tls()
        case 'authentication':
            return m.smtp_test_authentication()
        case 'sender_rejected':
            return m.smtp_test_sender_rejected()
        case 'recipient_rejected':
            return m.smtp_test_recipient_rejected()
        default:
            return m.smtp_test_failed()
    }
}
