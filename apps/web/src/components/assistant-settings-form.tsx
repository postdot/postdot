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
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from '@postdot/ui/components/select'
import { Switch } from '@postdot/ui/components/switch'
import { AddIcon } from '@solar-icons/react/linear/add'
import { BotIcon } from '@solar-icons/react/linear/bot'
import { ServerIcon } from '@solar-icons/react/linear/server'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useLocation } from '@tanstack/react-router'
import { useEffect, useMemo, useState, type FormEvent } from 'react'

import {
    AssistantConnectionDialog,
    connectionFailure,
    type AssistantConnection,
    type AssistantSettings,
} from '@/components/assistant-connection-dialog'
import { useAssistantWorkspace } from '@/components/assistant-workspace-context'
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
import { api } from '@/lib/api'
import {
    assistantConnectionDisplayName,
    assistantProviderDisplayName,
} from '@/lib/assistant-history'
import {
    assistantSettingsAnchor,
    assistantSettingsQueryKey,
} from '@/lib/assistant-settings-location'
import { useLanguage } from '@/lib/i18n'
import { formatMessageNumber } from '@/lib/message-number'
import * as m from '@/paraglide/messages.js'

type Limits = AssistantSettings['limits']

const defaultChoiceValue = (connectionId: string, model: string) =>
    connectionId && model ? `${connectionId}\0${model}` : ''

function parseDefaultChoice(value: string): { connectionId: string; model: string } {
    const separator = value.indexOf('\0')
    if (separator < 0) return { connectionId: '', model: '' }
    return {
        connectionId: value.slice(0, separator),
        model: value.slice(separator + 1),
    }
}

export function AssistantSettingsForm() {
    const client = useQueryClient()
    const { invalidateStatus } = useAssistantWorkspace()
    const query = useQuery({
        queryKey: assistantSettingsQueryKey,
        queryFn: api.getAssistantSettings,
    })
    if (query.isPending) return <SettingsLoadingState label={m.common_loading()} />
    if (query.isError)
        return (
            <SettingsErrorState
                message={m.assistant_settings_load_failed()}
                onRetry={() => void query.refetch()}
                retryLabel={m.common_retry()}
            />
        )
    return (
        <AssistantFields
            initial={query.data}
            onSaved={value => {
                client.setQueryData(assistantSettingsQueryKey, value)
                void invalidateStatus()
            }}
        />
    )
}

function AssistantFields({
    initial,
    onSaved,
}: {
    readonly initial: AssistantSettings
    readonly onSaved: (value: AssistantSettings) => void
}) {
    useLanguage()
    const { assistant } = useAssistantWorkspace()
    const hash = useLocation({ select: location => location.hash })
    useEffect(() => {
        if (!assistant && hash === assistantSettingsAnchor) {
            document.getElementById(assistantSettingsAnchor)?.scrollIntoView({ block: 'center' })
        }
    }, [assistant, hash])

    const [saved, setSaved] = useState(initial)
    const [form, setForm] = useState(() => ({
        enabled: initial.enabled,
        defaultConnectionId: initial.defaultConnectionId,
        defaultModel: initial.defaultModel,
        limits: initial.limits,
    }))
    const [dirty, setDirty] = useState(false)
    const [pending, setPending] = useState(false)
    const [notice, setNotice] = useTransientStatus()
    const [error, setError] = useState<string | null>(null)

    const [dialogOpen, setDialogOpen] = useState(false)
    const [editingConnection, setEditingConnection] = useState<AssistantConnection | null>(null)
    const [confirmAction, setConfirmAction] = useState<
        | { readonly kind: 'remove'; readonly connection: AssistantConnection }
        | { readonly kind: 'disable'; readonly connection: AssistantConnection }
        | null
    >(null)
    const [confirmPending, setConfirmPending] = useState(false)

    // A connection can also be edited from the model picker while this page stays mounted.
    if (initial !== saved) {
        setSaved(initial)
        setForm(current => reconcileForm(current, initial))
    }

    const compatibleLabel = m.assistant_settings_provider_compatible()

    const defaultOptions = useMemo(() => {
        const enabledConnections = saved.connections.filter(
            connection => connection.enabled && connection.models.length > 0
        )
        const multiple = enabledConnections.length > 1
        return enabledConnections.flatMap(connection => {
            const name = assistantConnectionDisplayName(connection, compatibleLabel)
            return connection.models.map(model => ({
                value: defaultChoiceValue(connection.id, model.id),
                connectionId: connection.id,
                model: model.id,
                label: multiple ? `${model.id} (${name})` : model.id,
            }))
        })
    }, [saved.connections, compatibleLabel])

    const defaultItems = useMemo(
        () => Object.fromEntries(defaultOptions.map(option => [option.value, option.label])),
        [defaultOptions]
    )

    function update(patch: Partial<typeof form>) {
        setForm(previous => ({ ...previous, ...patch }))
        setDirty(true)
        setNotice(null)
        setError(null)
    }

    function updateLimit(key: keyof Limits, value: string) {
        const parsed = Number.parseInt(value, 10)
        if (Number.isNaN(parsed)) return
        update({ limits: { ...form.limits, [key]: parsed } })
    }

    function reconcileForm(previous: typeof form, next: AssistantSettings): typeof form {
        if (!dirty) {
            return {
                enabled: next.enabled,
                defaultConnectionId: next.defaultConnectionId,
                defaultModel: next.defaultModel,
                limits: next.limits,
            }
        }
        // Keep unsaved page toggles/limits while ensuring the selected default stays valid.
        const stillValid = next.connections.some(
            connection =>
                connection.enabled &&
                connection.id === previous.defaultConnectionId &&
                connection.models.some(model => model.id === previous.defaultModel)
        )
        return {
            ...previous,
            defaultConnectionId: stillValid
                ? previous.defaultConnectionId
                : next.defaultConnectionId,
            defaultModel: stillValid ? previous.defaultModel : next.defaultModel,
        }
    }

    function applyServerSettings(next: AssistantSettings, statusMessage?: string) {
        onSaved(next)
        setError(null)
        if (statusMessage) setNotice(statusMessage)
    }

    async function save(event: FormEvent) {
        event.preventDefault()
        setPending(true)
        setError(null)
        setNotice(null)
        try {
            const value = await api.saveAssistantSettings({
                enabled: form.enabled,
                defaultConnectionId: form.defaultConnectionId,
                defaultModel: form.defaultModel,
                limits: form.limits,
            })
            onSaved(value)
            setForm({
                enabled: value.enabled,
                defaultConnectionId: value.defaultConnectionId,
                defaultModel: value.defaultModel,
                limits: value.limits,
            })
            setDirty(false)
            setNotice(
                value.enabled ? m.assistant_settings_saved_on() : m.assistant_settings_saved_off()
            )
        } catch (caught) {
            setError(connectionFailure(caught))
        } finally {
            setPending(false)
        }
    }

    async function toggleConnectionEnabled(connection: AssistantConnection, nextEnabled: boolean) {
        if (!nextEnabled && connection.conversationCount > 0) {
            setConfirmAction({ kind: 'disable', connection })
            return
        }
        setConfirmPending(true)
        setError(null)
        setNotice(null)
        try {
            const result = await api.updateAssistantConnection(connection.id, {
                provider: connection.provider,
                label: connection.label,
                baseUrl: connection.baseUrl,
                enabled: nextEnabled,
                models: connection.models,
                contextWindow: connection.contextWindow,
            })
            applyServerSettings(result.settings, m.assistant_connection_saved())
        } catch (caught) {
            setError(connectionFailure(caught))
        } finally {
            setConfirmPending(false)
        }
    }

    async function executeConfirmedAction() {
        if (confirmAction === null) return
        setConfirmPending(true)
        setError(null)
        setNotice(null)
        try {
            if (confirmAction.kind === 'remove') {
                const result = await api.deleteAssistantConnection(confirmAction.connection.id)
                applyServerSettings(result.settings, m.assistant_connection_removed())
            } else {
                const connection = confirmAction.connection
                const result = await api.updateAssistantConnection(connection.id, {
                    provider: connection.provider,
                    label: connection.label,
                    baseUrl: connection.baseUrl,
                    enabled: false,
                    models: connection.models,
                    contextWindow: connection.contextWindow,
                })
                applyServerSettings(result.settings, m.assistant_connection_saved())
            }
            setConfirmAction(null)
        } catch (caught) {
            setError(connectionFailure(caught))
        } finally {
            setConfirmPending(false)
        }
    }

    const selectedDefaultValue = defaultChoiceValue(form.defaultConnectionId, form.defaultModel)
    const needsProviderConnection =
        saved.connections.length === 0 && !saved.enabled && !form.enabled
    const showConnections = form.enabled || saved.connections.length > 0 || needsProviderConnection

    return (
        <SettingsSection
            info={m.assistant_settings_description()}
            id={assistantSettingsAnchor}
            title={m.assistant_settings_title()}>
            {saved.source === 'deployment' ? (
                <SettingsStatusLine>{m.assistant_settings_deployment()}</SettingsStatusLine>
            ) : null}
            <form
                id="assistant-settings-form"
                className="space-y-4"
                onSubmit={event => void save(event)}>
                <SettingsCard>
                    <fieldset disabled={pending}>
                        <SettingsRow
                            control={
                                <Switch
                                    id="assistant-enabled"
                                    checked={form.enabled}
                                    disabled={needsProviderConnection}
                                    aria-describedby={
                                        needsProviderConnection
                                            ? 'assistant-enabled-connection-note'
                                            : undefined
                                    }
                                    onCheckedChange={enabled => update({ enabled })}
                                />
                            }
                            description={m.assistant_settings_enabled_description()}
                            htmlFor="assistant-enabled"
                            icon={<BotIcon />}
                            title={m.assistant_settings_enabled()}
                        />
                        {needsProviderConnection ? (
                            <p
                                id="assistant-enabled-connection-note"
                                className="px-4 pb-3 text-xs text-muted-foreground">
                                {m.assistant_settings_connection_note()}
                            </p>
                        ) : null}
                        {form.enabled && defaultOptions.length > 0 ? (
                            <div className="px-4 pt-2 pb-4">
                                <Field>
                                    <FieldLabel htmlFor="assistant-default-model">
                                        {m.assistant_default_model()}
                                    </FieldLabel>
                                    <Select
                                        items={defaultItems}
                                        value={selectedDefaultValue || null}
                                        onValueChange={value => {
                                            if (value === null) return
                                            const parsed = parseDefaultChoice(value)
                                            update({
                                                defaultConnectionId: parsed.connectionId,
                                                defaultModel: parsed.model,
                                            })
                                        }}>
                                        <SelectTrigger id="assistant-default-model">
                                            <SelectValue />
                                        </SelectTrigger>
                                        <SelectContent align="start">
                                            {defaultOptions.map(option => (
                                                <SelectItem key={option.value} value={option.value}>
                                                    {option.label}
                                                </SelectItem>
                                            ))}
                                        </SelectContent>
                                    </Select>
                                </Field>
                            </div>
                        ) : null}
                    </fieldset>
                </SettingsCard>

                {showConnections ? (
                    <SettingsCard>
                        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
                            <p className="text-sm font-medium">{m.assistant_connections_title()}</p>
                            <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                disabled={
                                    pending || confirmPending || saved.connections.length >= 20
                                }
                                onClick={() => {
                                    setEditingConnection(null)
                                    setDialogOpen(true)
                                }}>
                                <AddIcon aria-hidden="true" />
                                {m.assistant_connection_add()}
                            </Button>
                        </div>

                        {saved.connections.length === 0 ? (
                            <div className="px-4 py-6 text-center text-sm text-muted-foreground">
                                {m.assistant_connections_empty()}
                            </div>
                        ) : (
                            saved.connections.map(connection => {
                                const displayName = assistantConnectionDisplayName(
                                    connection,
                                    compatibleLabel
                                )
                                const isDefault =
                                    connection.id === form.defaultConnectionId &&
                                    form.defaultModel !== ''
                                const providerName = assistantProviderDisplayName(
                                    connection.provider,
                                    compatibleLabel
                                )
                                const metaParts = [
                                    connection.label.trim() !== '' &&
                                    connection.provider !== 'openai-compatible'
                                        ? providerName
                                        : null,
                                    connection.provider === 'openai-compatible' &&
                                    connection.baseUrl
                                        ? connection.baseUrl
                                        : null,
                                    m.assistant_connection_models_count({
                                        count: formatMessageNumber(connection.models.length),
                                    }),
                                    connection.hasApiKey
                                        ? m.assistant_connection_api_key_stored()
                                        : null,
                                ].filter(Boolean)
                                return (
                                    <div
                                        key={connection.id}
                                        className="flex flex-col gap-3 px-4 py-3 page-sm:flex-row page-sm:items-center page-sm:justify-between page-sm:gap-x-6">
                                        <span className="flex min-w-0 flex-1 items-center gap-3">
                                            <span
                                                aria-hidden="true"
                                                className="flex size-8 shrink-0 items-center justify-center rounded-md bg-surface-inset text-muted-foreground [&_svg]:size-[18px]">
                                                {connection.provider === 'openai-compatible' ? (
                                                    <ServerIcon />
                                                ) : (
                                                    <BotIcon />
                                                )}
                                            </span>
                                            <span className="min-w-0">
                                                <span className="flex flex-wrap items-center gap-2 text-sm font-medium">
                                                    <span className="truncate">{displayName}</span>
                                                    {isDefault ? (
                                                        <span className="text-xs font-normal text-muted-foreground">
                                                            {m.assistant_connection_default_badge()}
                                                        </span>
                                                    ) : null}
                                                    {!connection.enabled ? (
                                                        <span className="text-xs font-normal text-muted-foreground">
                                                            {m.assistant_connection_disabled_badge()}
                                                        </span>
                                                    ) : null}
                                                </span>
                                                <span className="mt-0.5 block break-words text-xs text-muted-foreground">
                                                    {metaParts.join(' · ')}
                                                </span>
                                            </span>
                                        </span>
                                        <div className="flex shrink-0 flex-wrap items-center justify-end gap-2">
                                            <Switch
                                                aria-label={m.assistant_connection_toggle({
                                                    name: displayName,
                                                })}
                                                checked={connection.enabled}
                                                disabled={pending || confirmPending}
                                                onCheckedChange={nextEnabled =>
                                                    void toggleConnectionEnabled(
                                                        connection,
                                                        nextEnabled
                                                    )
                                                }
                                            />
                                            <Button
                                                type="button"
                                                size="sm"
                                                variant="outline"
                                                disabled={pending || confirmPending}
                                                onClick={() => {
                                                    setEditingConnection(connection)
                                                    setDialogOpen(true)
                                                }}>
                                                {m.common_edit()}
                                            </Button>
                                            <Button
                                                type="button"
                                                size="sm"
                                                variant="ghost"
                                                disabled={pending || confirmPending}
                                                onClick={() =>
                                                    setConfirmAction({
                                                        kind: 'remove',
                                                        connection,
                                                    })
                                                }>
                                                {m.assistant_connection_remove()}
                                            </Button>
                                        </div>
                                    </div>
                                )
                            })
                        )}
                    </SettingsCard>
                ) : null}

                {form.enabled ? (
                    <SettingsCard>
                        <fieldset className="space-y-4 p-4" disabled={pending}>
                            <legend className="sr-only">{m.assistant_settings_limits()}</legend>
                            <p className="text-sm font-medium">{m.assistant_settings_limits()}</p>
                            <div className="grid gap-4 page-sm:grid-cols-2">
                                <LimitField
                                    id="assistant-max-running"
                                    label={m.assistant_settings_max_running()}
                                    hint={m.assistant_settings_max_running_hint()}
                                    max={50}
                                    value={form.limits.maxRunning}
                                    onChange={value => updateLimit('maxRunning', value)}
                                />
                                <LimitField
                                    id="assistant-max-turns"
                                    label={m.assistant_settings_max_turns()}
                                    hint={m.assistant_settings_max_turns_hint()}
                                    max={50}
                                    value={form.limits.maxTurns}
                                    onChange={value => updateLimit('maxTurns', value)}
                                />
                                <LimitField
                                    id="assistant-timeout"
                                    label={m.assistant_settings_timeout()}
                                    hint={m.assistant_settings_timeout_hint()}
                                    min={10}
                                    max={900}
                                    value={form.limits.answerTimeoutSeconds}
                                    onChange={value => updateLimit('answerTimeoutSeconds', value)}
                                />
                                <LimitField
                                    id="assistant-retention"
                                    label={m.assistant_settings_retention()}
                                    hint={m.assistant_settings_retention_hint()}
                                    max={3650}
                                    value={form.limits.retentionDays}
                                    onChange={value => updateLimit('retentionDays', value)}
                                />
                            </div>
                        </fieldset>
                    </SettingsCard>
                ) : null}

                {error && !dirty && (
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
                    error={dirty ? error : null}
                    message={m.common_unsaved_changes()}
                    pending={pending}
                    onSave={() => submitForm('assistant-settings-form')}
                    onDiscard={() => {
                        setForm({
                            enabled: saved.enabled,
                            defaultConnectionId: saved.defaultConnectionId,
                            defaultModel: saved.defaultModel,
                            limits: saved.limits,
                        })
                        setDirty(false)
                        setError(null)
                        setNotice(null)
                    }}
                />
            ) : null}

            <AssistantConnectionDialog
                open={dialogOpen}
                onOpenChange={setDialogOpen}
                editing={editingConnection}
                onSaved={nextSettings =>
                    applyServerSettings(nextSettings, m.assistant_connection_saved())
                }
            />

            <Dialog
                open={confirmAction !== null}
                onOpenChange={open => {
                    if (!open && !confirmPending) setConfirmAction(null)
                }}>
                <DialogContent>
                    {confirmAction !== null ? (
                        <>
                            <DialogHeader>
                                <DialogTitle>
                                    {confirmAction.kind === 'remove'
                                        ? m.assistant_connection_remove_title({
                                              name: assistantConnectionDisplayName(
                                                  confirmAction.connection,
                                                  compatibleLabel
                                              ),
                                          })
                                        : m.assistant_connection_disable_title({
                                              name: assistantConnectionDisplayName(
                                                  confirmAction.connection,
                                                  compatibleLabel
                                              ),
                                          })}
                                </DialogTitle>
                                <DialogDescription>
                                    {confirmAction.kind === 'remove'
                                        ? confirmAction.connection.conversationCount > 0
                                            ? m.assistant_connection_remove_confirm_used({
                                                  count: formatMessageNumber(
                                                      confirmAction.connection.conversationCount
                                                  ),
                                              })
                                            : m.assistant_connection_remove_confirm_unused()
                                        : m.assistant_connection_disable_confirm({
                                              count: formatMessageNumber(
                                                  confirmAction.connection.conversationCount
                                              ),
                                          })}
                                </DialogDescription>
                            </DialogHeader>
                            <DialogFooter>
                                <Button
                                    type="button"
                                    variant="ghost"
                                    disabled={confirmPending}
                                    onClick={() => setConfirmAction(null)}>
                                    {m.common_cancel()}
                                </Button>
                                <Button
                                    type="button"
                                    variant={
                                        confirmAction.kind === 'remove' ? 'destructive' : 'default'
                                    }
                                    disabled={confirmPending}
                                    onClick={() => void executeConfirmedAction()}>
                                    {confirmAction.kind === 'remove'
                                        ? m.assistant_connection_remove()
                                        : m.assistant_connection_disable_action()}
                                </Button>
                            </DialogFooter>
                        </>
                    ) : null}
                </DialogContent>
            </Dialog>
        </SettingsSection>
    )
}

function LimitField({
    id,
    label,
    hint,
    min = 1,
    max,
    value,
    onChange,
}: {
    readonly id: string
    readonly label: string
    readonly hint: string
    readonly min?: number
    readonly max: number
    readonly value: number
    readonly onChange: (value: string) => void
}) {
    return (
        <Field>
            <FieldLabel htmlFor={id}>{label}</FieldLabel>
            <Input
                id={id}
                type="number"
                inputMode="numeric"
                required
                min={min}
                max={max}
                value={value}
                onChange={event => onChange(event.target.value)}
            />
            <FieldDescription>{hint}</FieldDescription>
        </Field>
    )
}
