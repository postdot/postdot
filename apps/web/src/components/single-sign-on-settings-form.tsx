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
import { Switch } from '@postdot/ui/components/switch'
import { CopyIcon } from '@solar-icons/react/linear/copy'
import { LoginIcon } from '@solar-icons/react/linear/login'
import { UserPlusIcon } from '@solar-icons/react/linear/user-plus'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useState, type FormEvent } from 'react'

import {
    SettingsCard,
    SettingsErrorState,
    SettingsLoadingState,
    SettingsRow,
    SettingsSection,
} from '@/components/settings-layout'
import { submitForm, UnsavedChangesBar } from '@/components/unsaved-changes-bar'
import { api, ApiError } from '@/lib/api'
import * as m from '@/paraglide/messages.js'

type SingleSignOnSettings = Awaited<ReturnType<typeof api.getSingleSignOnSettings>>

const queryKey = ['installation-single-sign-on'] as const

export function SingleSignOnSettingsForm() {
    const client = useQueryClient()
    const query = useQuery({ queryKey, queryFn: api.getSingleSignOnSettings })
    if (query.isPending) return <SettingsLoadingState label={m.common_loading()} />
    if (query.isError)
        return (
            <SettingsErrorState
                message={m.sso_load_failed()}
                onRetry={() => void query.refetch()}
                retryLabel={m.common_retry()}
            />
        )
    return (
        <SingleSignOnFields
            initial={query.data}
            onSaved={value => client.setQueryData(queryKey, value)}
        />
    )
}

function SingleSignOnFields({
    initial,
    onSaved,
}: {
    readonly initial: SingleSignOnSettings
    readonly onSaved: (value: SingleSignOnSettings) => void
}) {
    const [form, setForm] = useState(() => ({
        enabled: initial.enabled,
        issuerUrl: initial.issuerUrl,
        clientId: initial.clientId,
        buttonLabel: initial.buttonLabel,
        allowAutoCreate: initial.allowAutoCreate,
        clientSecret: undefined as string | null | undefined,
    }))
    const [saved, setSaved] = useState(initial)
    const [dirty, setDirty] = useState(false)
    const [pending, setPending] = useState(false)
    const [notice, setNotice] = useState<string | null>(null)
    const [error, setError] = useState<string | null>(null)
    const [copied, setCopied] = useState(false)
    const [disableConfirmOpen, setDisableConfirmOpen] = useState(false)

    function update(patch: Partial<typeof form>) {
        setForm(previous => ({ ...previous, ...patch }))
        setDirty(true)
        setNotice(null)
        setError(null)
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
        setPending(true)
        setError(null)
        setNotice(null)
        try {
            const { clientSecret, ...rest } = form
            const value = await api.saveSingleSignOnSettings({
                ...rest,
                ...(clientSecret === undefined ? {} : { clientSecret }),
            })
            setSaved(value)
            onSaved(value)
            setForm(previous => ({ ...previous, clientSecret: undefined }))
            setDirty(false)
            setDisableConfirmOpen(false)
            setNotice(value.enabled ? m.sso_saved_enabled() : m.sso_saved_disabled())
        } catch (caught) {
            setDisableConfirmOpen(false)
            setError(saveFailure(caught))
        } finally {
            setPending(false)
        }
    }

    function copyCallback() {
        void navigator.clipboard.writeText(saved.callbackUrl).then(() => {
            setCopied(true)
            window.setTimeout(() => setCopied(false), 2000)
        })
    }

    return (
        <SettingsSection
            description={
                saved.source === 'deployment'
                    ? `${m.sso_description()} ${m.sso_deployment()}`
                    : m.sso_description()
            }
            id="sso-title"
            title={m.sso_title()}>
            <form
                id="single-sign-on-settings-form"
                className="space-y-4"
                onSubmit={save}>
                <SettingsCard>
                    <fieldset disabled={pending}>
                        <SettingsRow
                            control={
                                <Switch
                                    id="sso-enabled"
                                    checked={form.enabled}
                                    onCheckedChange={enabled => update({ enabled })}
                                />
                            }
                            description={m.sso_enabled_description()}
                            htmlFor="sso-enabled"
                            icon={<LoginIcon />}
                            title={m.sso_enabled()}
                        />
                        {form.enabled ? (
                            <div className="space-y-5 border-t border-border p-4">
                                <Field>
                                    <FieldLabel htmlFor="sso-callback">
                                        {m.sso_callback_url()}
                                    </FieldLabel>
                                    <div className="flex gap-2">
                                        <Input
                                            id="sso-callback"
                                            readOnly
                                            value={saved.callbackUrl}
                                            className="font-mono text-xs"
                                            onFocus={event => event.currentTarget.select()}
                                        />
                                        <Button
                                            type="button"
                                            variant="outline"
                                            onClick={copyCallback}>
                                            <CopyIcon aria-hidden="true" />
                                            {copied ? m.two_factor_copied() : m.common_copy()}
                                        </Button>
                                    </div>
                                    <FieldDescription>{m.sso_callback_url_hint()}</FieldDescription>
                                </Field>
                                <Field>
                                    <FieldLabel htmlFor="sso-issuer">{m.sso_issuer()}</FieldLabel>
                                    <Input
                                        id="sso-issuer"
                                        type="url"
                                        required
                                        value={form.issuerUrl}
                                        onChange={event =>
                                            update({ issuerUrl: event.target.value })
                                        }
                                        autoComplete="off"
                                        placeholder="https://auth.example.com/application/o/postdot/"
                                    />
                                    <FieldDescription>{m.sso_issuer_hint()}</FieldDescription>
                                </Field>
                                <div className="grid gap-4 sm:grid-cols-2">
                                    <Field>
                                        <FieldLabel htmlFor="sso-client-id">
                                            {m.sso_client_id()}
                                        </FieldLabel>
                                        <Input
                                            id="sso-client-id"
                                            required
                                            value={form.clientId}
                                            onChange={event =>
                                                update({ clientId: event.target.value })
                                            }
                                            autoComplete="off"
                                        />
                                    </Field>
                                    <Field>
                                        <FieldLabel htmlFor="sso-client-secret">
                                            {m.sso_client_secret()}
                                        </FieldLabel>
                                        <Input
                                            id="sso-client-secret"
                                            type="password"
                                            value={form.clientSecret ?? ''}
                                            onChange={event =>
                                                update({
                                                    clientSecret: event.target.value || undefined,
                                                })
                                            }
                                            autoComplete="new-password"
                                            placeholder={
                                                saved.hasClientSecret && form.clientSecret !== null
                                                    ? m.sso_client_secret_saved()
                                                    : undefined
                                            }
                                        />
                                    </Field>
                                </div>
                                {saved.hasClientSecret && form.clientSecret !== null ? (
                                    <Button
                                        type="button"
                                        variant="ghost"
                                        size="sm"
                                        onClick={() => update({ clientSecret: null })}>
                                        {m.sso_client_secret_remove()}
                                    </Button>
                                ) : null}
                                <Field>
                                    <FieldLabel htmlFor="sso-label">{m.sso_label()}</FieldLabel>
                                    <Input
                                        id="sso-label"
                                        required
                                        maxLength={40}
                                        value={form.buttonLabel}
                                        onChange={event =>
                                            update({ buttonLabel: event.target.value })
                                        }
                                        autoComplete="off"
                                        placeholder="Authentik"
                                    />
                                    <FieldDescription>
                                        {m.sso_label_hint({
                                            button: m.sso_sign_in_with({
                                                provider: form.buttonLabel.trim() || 'Authentik',
                                            }),
                                        })}
                                    </FieldDescription>
                                </Field>
                            </div>
                        ) : null}
                        {form.enabled ? (
                            <SettingsRow
                                control={
                                    <Switch
                                        id="sso-auto-create"
                                        checked={form.allowAutoCreate}
                                        onCheckedChange={allowAutoCreate =>
                                            update({ allowAutoCreate })
                                        }
                                    />
                                }
                                description={m.sso_auto_create_description()}
                                htmlFor="sso-auto-create"
                                icon={<UserPlusIcon />}
                                title={m.sso_auto_create()}
                            />
                        ) : null}
                    </fieldset>
                </SettingsCard>
                {error && (
                    <p role="alert" className="text-sm text-destructive">
                        {error}
                    </p>
                )}
                {notice && (
                    <p role="status" className="text-sm">
                        {notice}
                    </p>
                )}
            </form>
            {dirty ? (
                <UnsavedChangesBar
                    message={m.common_unsaved_changes()}
                    pending={pending}
                    onSave={() => submitForm('single-sign-on-settings-form')}
                    onDiscard={() => {
                        setForm({
                            enabled: saved.enabled,
                            issuerUrl: saved.issuerUrl,
                            clientId: saved.clientId,
                            buttonLabel: saved.buttonLabel,
                            allowAutoCreate: saved.allowAutoCreate,
                            clientSecret: undefined,
                        })
                        setDirty(false)
                        setError(null)
                    }}
                />
            ) : null}
            <Dialog
                open={disableConfirmOpen}
                onOpenChange={open => {
                    if (!open && !pending) setDisableConfirmOpen(false)
                }}>
                <DialogContent className="bg-surface-raised sm:max-w-md">
                    <DialogHeader className="pr-8">
                        <DialogTitle>{m.sso_disable_confirm_title()}</DialogTitle>
                        <DialogDescription>{m.sso_disable_confirm_description()}</DialogDescription>
                    </DialogHeader>
                    <DialogFooter>
                        <Button
                            disabled={pending}
                            onClick={() => setDisableConfirmOpen(false)}
                            size="sm"
                            type="button"
                            variant="outline">
                            {m.common_cancel()}
                        </Button>
                        <Button
                            disabled={pending}
                            onClick={() => void commitSave()}
                            size="sm"
                            type="button"
                            variant="destructive">
                            {m.sso_disable_confirm_submit()}
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>
        </SettingsSection>
    )
}

function saveFailure(caught: unknown): string {
    if (caught instanceof ApiError) {
        switch (caught.code) {
            case 'single_sign_on_discovery_failed':
                return m.sso_error_discovery()
            case 'single_sign_on_invalid_issuer':
                return m.sso_error_issuer({ detail: caught.message })
            case 'single_sign_on_missing_fields':
                return m.sso_error_missing()
        }
    }
    return m.sso_save_failed()
}
