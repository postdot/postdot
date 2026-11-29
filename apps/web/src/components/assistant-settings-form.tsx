import { Button } from '@postdot/ui/components/button'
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
import { StarsIcon } from '@solar-icons/react/linear/stars'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useLocation } from '@tanstack/react-router'
import { useEffect, useId, useState, type FormEvent } from 'react'

import { useAssistantWorkspace } from '@/components/assistant-workspace-context'
import {
    SettingsCard,
    SettingsErrorState,
    SettingsLoadingState,
    SettingsRow,
    SettingsSection,
} from '@/components/settings-layout'
import { submitForm, UnsavedChangesBar } from '@/components/unsaved-changes-bar'
import { api, ApiError } from '@/lib/api'
import { assistantSettingsAnchor } from '@/lib/assistant-settings-location'
import { useLanguage } from '@/lib/i18n'
import * as m from '@/paraglide/messages.js'

type AssistantSettings = Awaited<ReturnType<typeof api.getAssistantSettings>>
type Provider = AssistantSettings['provider']
type Limits = AssistantSettings['limits']

const queryKey = ['installation-assistant'] as const

function sameOrigin(left: string, right: string): boolean {
    try {
        return new URL(left.trim()).origin === new URL(right.trim()).origin
    } catch {
        return false
    }
}

const providerLabels: Record<Provider, () => string> = {
    'openai-compatible': m.assistant_settings_provider_compatible,
    openai: () => 'OpenAI',
    anthropic: () => 'Anthropic',
    google: () => 'Google Gemini',
    openrouter: () => 'OpenRouter',
}
const providers = Object.keys(providerLabels) as Provider[]

export function AssistantSettingsForm() {
    const client = useQueryClient()
    const { invalidateStatus } = useAssistantWorkspace()
    const query = useQuery({ queryKey, queryFn: api.getAssistantSettings })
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
                client.setQueryData(queryKey, value)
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
    const modelListId = useId()
    const [form, setForm] = useState(() => ({
        enabled: initial.enabled,
        provider: initial.provider,
        baseUrl: initial.baseUrl,
        model: initial.model,
        models: initial.models.length ? initial.models : [{ id: '', note: '' }],
        contextWindow: initial.contextWindow,
        limits: initial.limits,
        apiKey: undefined as string | null | undefined,
    }))
    const [saved, setSaved] = useState(initial)
    const [dirty, setDirty] = useState(false)
    const [pending, setPending] = useState<'save' | 'test' | null>(null)
    const [notice, setNotice] = useState<string | null>(null)
    const [error, setError] = useState<string | null>(null)
    const catalog = useQuery({
        queryKey: ['assistant-models', form.provider],
        queryFn: () => api.listAssistantModels(form.provider),
        enabled: form.enabled && form.provider !== 'openai-compatible',
        staleTime: 60 * 60_000,
    })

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
    const input = () => {
        const { apiKey, ...rest } = form
        return {
            ...rest,
            models: rest.models.filter(model => model.id.trim()),
            ...(apiKey === undefined ? {} : { apiKey }),
        }
    }

    async function save(event: FormEvent) {
        event.preventDefault()
        setPending('save')
        setError(null)
        setNotice(null)
        try {
            const value = await api.saveAssistantSettings(input())
            setSaved(value)
            onSaved(value)
            setForm(previous => ({
                ...previous,
                baseUrl: value.baseUrl,
                model: value.model,
                models: value.models.length ? value.models : [{ id: '', note: '' }],
                apiKey: undefined,
            }))
            setDirty(false)
            setNotice(
                value.enabled ? m.assistant_settings_saved_on() : m.assistant_settings_saved_off()
            )
        } catch (caught) {
            setError(failure(caught))
        } finally {
            setPending(null)
        }
    }

    async function test() {
        setPending('test')
        setError(null)
        setNotice(null)
        try {
            const result = await api.testAssistantSettings(input())
            if (result.ok)
                setNotice(
                    m.assistant_settings_test_ok({
                        seconds: (result.latencyMs / 1000).toFixed(1),
                    })
                )
            else setError(m.assistant_settings_test_failed({ detail: result.message }))
        } catch (caught) {
            setError(failure(caught))
        } finally {
            setPending(null)
        }
    }

    const keyKept =
        saved.hasApiKey &&
        form.apiKey !== null &&
        form.provider === saved.provider &&
        (form.provider !== 'openai-compatible' || sameOrigin(form.baseUrl, saved.baseUrl))

    return (
        <SettingsSection
            description={
                saved.source === 'deployment'
                    ? `${m.assistant_settings_description()} ${m.assistant_settings_deployment()}`
                    : m.assistant_settings_description()
            }
            id={assistantSettingsAnchor}
            title={m.assistant_settings_title()}>
            <form
                id="assistant-settings-form"
                className="space-y-4"
                onSubmit={event => void save(event)}>
                <SettingsCard>
                    <fieldset disabled={pending !== null}>
                        <SettingsRow
                            control={
                                <Switch
                                    id="assistant-enabled"
                                    checked={form.enabled}
                                    onCheckedChange={enabled => update({ enabled })}
                                />
                            }
                            description={m.assistant_settings_enabled_description()}
                            htmlFor="assistant-enabled"
                            icon={<StarsIcon />}
                            title={m.assistant_settings_enabled()}
                        />
                        {form.enabled ? (
                            <div className="space-y-5 border-t border-border p-4">
                                <Field>
                                    <FieldLabel htmlFor="assistant-provider">
                                        {m.assistant_settings_provider()}
                                    </FieldLabel>
                                    <Select
                                        items={Object.fromEntries(
                                            providers.map(id => [id, providerLabels[id]()])
                                        )}
                                        value={form.provider}
                                        onValueChange={value => {
                                            if (value !== null)
                                                update({
                                                    provider: value as Provider,
                                                    model: '',
                                                    models: [{ id: '', note: '' }],
                                                })
                                        }}>
                                        <SelectTrigger id="assistant-provider">
                                            <SelectValue />
                                        </SelectTrigger>
                                        <SelectContent align="start">
                                            {providers.map(id => (
                                                <SelectItem key={id} value={id}>
                                                    {providerLabels[id]()}
                                                </SelectItem>
                                            ))}
                                        </SelectContent>
                                    </Select>
                                </Field>
                                {form.provider === 'openai-compatible' ? (
                                    <Field>
                                        <FieldLabel htmlFor="assistant-base-url">
                                            {m.assistant_settings_base_url()}
                                        </FieldLabel>
                                        <Input
                                            id="assistant-base-url"
                                            type="url"
                                            required
                                            value={form.baseUrl}
                                            onChange={event =>
                                                update({ baseUrl: event.target.value })
                                            }
                                            autoComplete="off"
                                            placeholder="http://ollama:11434/v1"
                                        />
                                        <FieldDescription>
                                            {m.assistant_settings_base_url_hint()}
                                        </FieldDescription>
                                    </Field>
                                ) : null}
                                <fieldset className="grid gap-2">
                                    <legend className="mb-2 text-sm font-medium">
                                        {m.assistant_enabled_models()}
                                    </legend>
                                    <datalist id={modelListId}>
                                        {(catalog.data?.models ?? []).map(model => (
                                            <option key={model.id} value={model.id}>
                                                {model.name}
                                            </option>
                                        ))}
                                    </datalist>
                                    {form.models.map((model, index) => (
                                        <div
                                            key={index}
                                            className="grid gap-2 rounded-md border p-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]">
                                            <Field>
                                                <FieldLabel
                                                    htmlFor={`${modelListId}-model-${index}`}>
                                                    {m.assistant_settings_model()}
                                                </FieldLabel>
                                                <Input
                                                    id={`${modelListId}-model-${index}`}
                                                    list={modelListId}
                                                    maxLength={200}
                                                    value={model.id}
                                                    onChange={event => {
                                                        const id = event.target.value
                                                        update({
                                                            models: form.models.map(
                                                                (item, position) =>
                                                                    position === index
                                                                        ? { ...item, id }
                                                                        : item
                                                            ),
                                                            model:
                                                                form.model === model.id
                                                                    ? id
                                                                    : form.model,
                                                        })
                                                    }}
                                                />
                                            </Field>
                                            <Field>
                                                <FieldLabel
                                                    htmlFor={`${modelListId}-note-${index}`}>
                                                    {m.assistant_model_note()}
                                                </FieldLabel>
                                                <Input
                                                    id={`${modelListId}-note-${index}`}
                                                    maxLength={120}
                                                    value={model.note ?? ''}
                                                    onChange={event =>
                                                        update({
                                                            models: form.models.map(
                                                                (item, position) =>
                                                                    position === index
                                                                        ? {
                                                                              ...item,
                                                                              note: event.target
                                                                                  .value,
                                                                          }
                                                                        : item
                                                            ),
                                                        })
                                                    }
                                                />
                                            </Field>
                                            <Button
                                                type="button"
                                                variant="ghost"
                                                className="justify-self-end self-end"
                                                onClick={() => {
                                                    const remaining = form.models.filter(
                                                        (_, position) => position !== index
                                                    )
                                                    update({
                                                        models: remaining,
                                                        model:
                                                            form.model === model.id
                                                                ? (remaining[0]?.id ?? '')
                                                                : form.model,
                                                    })
                                                }}>
                                                {m.common_delete()}
                                            </Button>
                                        </div>
                                    ))}
                                    <Button
                                        type="button"
                                        className="justify-self-start"
                                        size="sm"
                                        variant="outline"
                                        disabled={form.models.length >= 50}
                                        onClick={() =>
                                            update({
                                                models: [...form.models, { id: '', note: '' }],
                                            })
                                        }>
                                        {m.assistant_add_model()}
                                    </Button>
                                </fieldset>
                                <Field>
                                    <FieldLabel htmlFor="assistant-default-model">
                                        {m.assistant_default_model()}
                                    </FieldLabel>
                                    <Select
                                        value={form.model || null}
                                        onValueChange={model => update({ model: model ?? '' })}>
                                        <SelectTrigger id="assistant-default-model">
                                            <SelectValue />
                                        </SelectTrigger>
                                        <SelectContent>
                                            {[
                                                ...new Set(
                                                    form.models
                                                        .map(model => model.id)
                                                        .filter(id => id.trim())
                                                ),
                                            ].map(id => (
                                                <SelectItem key={id} value={id}>
                                                    {id}
                                                </SelectItem>
                                            ))}
                                        </SelectContent>
                                    </Select>
                                </Field>
                                <div>
                                    <Field>
                                        <FieldLabel htmlFor="assistant-api-key">
                                            {m.assistant_settings_api_key()}
                                        </FieldLabel>
                                        <Input
                                            id="assistant-api-key"
                                            type="password"
                                            required={
                                                form.provider !== 'openai-compatible' && !keyKept
                                            }
                                            value={form.apiKey ?? ''}
                                            onChange={event =>
                                                update({ apiKey: event.target.value || undefined })
                                            }
                                            autoComplete="new-password"
                                            placeholder={
                                                keyKept
                                                    ? m.assistant_settings_api_key_saved()
                                                    : undefined
                                            }
                                        />
                                        <FieldDescription>
                                            {form.provider === 'openai-compatible'
                                                ? m.assistant_settings_api_key_hint_server()
                                                : m.assistant_settings_api_key_hint()}
                                        </FieldDescription>
                                    </Field>
                                </div>
                                {keyKept ? (
                                    <Button
                                        type="button"
                                        variant="ghost"
                                        size="sm"
                                        onClick={() => update({ apiKey: null })}>
                                        {m.assistant_settings_api_key_remove()}
                                    </Button>
                                ) : null}
                            </div>
                        ) : null}
                        {form.enabled ? (
                            <div className="border-t border-border px-4 py-3">
                                <Button
                                    type="button"
                                    variant="outline"
                                    disabled={pending !== null || form.model.trim() === ''}
                                    onClick={() => void test()}>
                                    {pending === 'test'
                                        ? m.assistant_settings_testing()
                                        : m.assistant_settings_test()}
                                </Button>
                            </div>
                        ) : null}
                    </fieldset>
                </SettingsCard>

                {form.enabled ? (
                    <SettingsCard>
                        <fieldset className="space-y-4 p-4" disabled={pending !== null}>
                            <legend className="sr-only">{m.assistant_settings_limits()}</legend>
                            <p className="text-sm font-medium">{m.assistant_settings_limits()}</p>
                            <div className="grid gap-4 sm:grid-cols-2">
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
                    pending={pending !== null}
                    onSave={() => submitForm('assistant-settings-form')}
                    onDiscard={() => {
                        setForm({
                            enabled: saved.enabled,
                            provider: saved.provider,
                            baseUrl: saved.baseUrl,
                            model: saved.model,
                            models: saved.models.length ? saved.models : [{ id: '', note: '' }],
                            contextWindow: saved.contextWindow,
                            limits: saved.limits,
                            apiKey: undefined,
                        })
                        setDirty(false)
                        setError(null)
                        setNotice(null)
                    }}
                />
            ) : null}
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

function failure(caught: unknown): string {
    if (caught instanceof ApiError) {
        switch (caught.code) {
            case 'assistant_missing_fields':
                return m.assistant_settings_error_model()
            case 'assistant_invalid_base_url':
                return m.assistant_settings_error_base_url()
            case 'assistant_missing_api_key':
                return m.assistant_settings_error_api_key()
        }
    }
    return m.assistant_settings_save_failed()
}
