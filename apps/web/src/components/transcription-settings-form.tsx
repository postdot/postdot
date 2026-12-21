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
import { MicrophoneIcon } from '@solar-icons/react/linear/microphone'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useState, type FormEvent } from 'react'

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
import { api, ApiError } from '@/lib/api'
import { useLanguage } from '@/lib/i18n'
import { formatMessageNumber } from '@/lib/message-number'
import * as m from '@/paraglide/messages.js'

type TranscriptionSettings = Awaited<ReturnType<typeof api.getTranscriptionSettings>>
type Provider = TranscriptionSettings['provider']

const queryKey = ['installation-transcription'] as const

function sameOrigin(left: string, right: string): boolean {
    try {
        return new URL(left.trim()).origin === new URL(right.trim()).origin
    } catch {
        return false
    }
}

const providerLabels: Record<Provider, () => string> = {
    'openai-compatible': m.transcription_settings_provider_compatible,
    openai: () => 'OpenAI',
    groq: () => 'Groq',
    mistral: () => 'Mistral',
}
const providerModelPlaceholders: Record<Provider, string> = {
    'openai-compatible': 'Systran/faster-whisper-small',
    openai: 'gpt-4o-mini-transcribe',
    groq: 'whisper-large-v3-turbo',
    mistral: 'voxtral-mini-latest',
}
const providers = Object.keys(providerLabels) as Provider[]

/** Dictation for the assistant composer (SPEC-019): off until a transcription model is set. */
export function TranscriptionSettingsForm() {
    const client = useQueryClient()
    const { invalidateStatus } = useAssistantWorkspace()
    const query = useQuery({ queryKey, queryFn: api.getTranscriptionSettings })
    if (query.isPending) return <SettingsLoadingState label={m.common_loading()} />
    if (query.isError)
        return (
            <SettingsErrorState
                message={m.transcription_settings_load_failed()}
                onRetry={() => void query.refetch()}
                retryLabel={m.common_retry()}
            />
        )
    return (
        <TranscriptionFields
            initial={query.data}
            onSaved={value => {
                client.setQueryData(queryKey, value)
                void invalidateStatus()
            }}
        />
    )
}

function TranscriptionFields({
    initial,
    onSaved,
}: {
    readonly initial: TranscriptionSettings
    readonly onSaved: (value: TranscriptionSettings) => void
}) {
    useLanguage()
    const [form, setForm] = useState(() => ({
        enabled: initial.enabled,
        provider: initial.provider,
        baseUrl: initial.baseUrl,
        model: initial.model,
        maxSeconds: initial.maxSeconds,
        apiKey: undefined as string | null | undefined,
    }))
    const [saved, setSaved] = useState(initial)
    const [dirty, setDirty] = useState(false)
    const [pending, setPending] = useState<'save' | 'test' | null>(null)
    const [notice, setNotice] = useTransientStatus()
    const [error, setError] = useState<string | null>(null)

    function update(patch: Partial<typeof form>) {
        setForm(previous => ({ ...previous, ...patch }))
        setDirty(true)
        setNotice(null)
        setError(null)
    }
    const input = () => {
        const { apiKey, ...rest } = form
        return { ...rest, ...(apiKey === undefined ? {} : { apiKey }) }
    }

    async function save(event: FormEvent) {
        event.preventDefault()
        setPending('save')
        setError(null)
        setNotice(null)
        try {
            const value = await api.saveTranscriptionSettings(input())
            setSaved(value)
            onSaved(value)
            setForm(previous => ({
                ...previous,
                baseUrl: value.baseUrl,
                model: value.model,
                maxSeconds: value.maxSeconds,
                apiKey: undefined,
            }))
            setDirty(false)
            setNotice(
                value.enabled
                    ? m.transcription_settings_saved_on()
                    : m.transcription_settings_saved_off()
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
            const result = await api.testTranscriptionSettings(input())
            if (result.ok)
                setNotice(
                    m.transcription_settings_test_ok({
                        seconds: formatMessageNumber(result.latencyMs / 1000, undefined, {
                            minimumFractionDigits: 1,
                            maximumFractionDigits: 1,
                        }),
                    })
                )
            else setError(m.transcription_settings_test_failed({ detail: result.message }))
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
            info={m.transcription_settings_description()}
            id="transcription-settings-title"
            title={m.transcription_settings_title()}>
            {saved.source === 'deployment' ? (
                <SettingsStatusLine>{m.assistant_settings_deployment()}</SettingsStatusLine>
            ) : null}
            <form
                id="transcription-settings-form"
                className="space-y-4"
                onSubmit={event => void save(event)}>
                <SettingsCard>
                    <fieldset disabled={pending !== null}>
                        <SettingsRow
                            control={
                                <Switch
                                    id="transcription-enabled"
                                    checked={form.enabled}
                                    onCheckedChange={enabled => update({ enabled })}
                                />
                            }
                            description={m.transcription_settings_enabled_description()}
                            htmlFor="transcription-enabled"
                            icon={<MicrophoneIcon />}
                            title={m.transcription_settings_enabled()}
                        />
                        {form.enabled ? (
                            <div className="space-y-5 border-t border-border p-4">
                                <Field>
                                    <FieldLabel htmlFor="transcription-provider">
                                        {m.assistant_settings_provider()}
                                    </FieldLabel>
                                    <Select
                                        items={Object.fromEntries(
                                            providers.map(id => [id, providerLabels[id]()])
                                        )}
                                        value={form.provider}
                                        onValueChange={value => {
                                            if (value === null) return
                                            const nextProvider = value as Provider
                                            const currentModel = form.model.trim()
                                            const isPreviousDefault =
                                                currentModel === '' ||
                                                currentModel ===
                                                    providerModelPlaceholders[form.provider]
                                            update({
                                                provider: nextProvider,
                                                ...(isPreviousDefault &&
                                                nextProvider !== 'openai-compatible'
                                                    ? {
                                                          model: providerModelPlaceholders[
                                                              nextProvider
                                                          ],
                                                      }
                                                    : {}),
                                            })
                                        }}>
                                        <SelectTrigger id="transcription-provider">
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
                                        <FieldLabel htmlFor="transcription-base-url">
                                            {m.assistant_settings_base_url()}
                                        </FieldLabel>
                                        <Input
                                            id="transcription-base-url"
                                            type="url"
                                            required
                                            value={form.baseUrl}
                                            onChange={event =>
                                                update({ baseUrl: event.target.value })
                                            }
                                            autoComplete="off"
                                            placeholder="http://speaches:8000/v1"
                                        />
                                        <FieldDescription>
                                            {m.transcription_settings_base_url_hint()}
                                        </FieldDescription>
                                    </Field>
                                ) : null}
                                <Field>
                                    <FieldLabel htmlFor="transcription-model">
                                        {m.assistant_settings_model()}
                                    </FieldLabel>
                                    <Input
                                        id="transcription-model"
                                        required
                                        maxLength={200}
                                        value={form.model}
                                        onChange={event => update({ model: event.target.value })}
                                        autoComplete="off"
                                        placeholder={providerModelPlaceholders[form.provider]}
                                    />
                                    <FieldDescription>
                                        {m.transcription_settings_model_hint()}
                                    </FieldDescription>
                                </Field>
                                <Field>
                                    <FieldLabel htmlFor="transcription-max-seconds">
                                        {m.transcription_settings_max_seconds()}
                                    </FieldLabel>
                                    <Input
                                        id="transcription-max-seconds"
                                        type="number"
                                        inputMode="numeric"
                                        required
                                        min={10}
                                        max={600}
                                        value={form.maxSeconds}
                                        onChange={event => {
                                            const parsed = Number.parseInt(event.target.value, 10)
                                            if (!Number.isNaN(parsed))
                                                update({ maxSeconds: parsed })
                                        }}
                                    />
                                    <FieldDescription>
                                        {m.transcription_settings_max_seconds_hint()}
                                    </FieldDescription>
                                </Field>
                                <Field>
                                    <FieldLabel htmlFor="transcription-api-key">
                                        {m.assistant_settings_api_key()}
                                    </FieldLabel>
                                    <Input
                                        id="transcription-api-key"
                                        type="password"
                                        required={form.provider !== 'openai-compatible' && !keyKept}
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
                                {keyKept ? (
                                    <Button
                                        type="button"
                                        variant="ghost"
                                        size="sm"
                                        onClick={() => update({ apiKey: null })}>
                                        {m.assistant_settings_api_key_remove()}
                                    </Button>
                                ) : null}
                                <p className="text-sm text-muted-foreground">
                                    {m.transcription_settings_privacy()}
                                </p>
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
                    pending={pending !== null}
                    onSave={() => submitForm('transcription-settings-form')}
                    onDiscard={() => {
                        setForm({
                            enabled: saved.enabled,
                            provider: saved.provider,
                            baseUrl: saved.baseUrl,
                            model: saved.model,
                            maxSeconds: saved.maxSeconds,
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

function failure(caught: unknown): string {
    if (caught instanceof ApiError) {
        switch (caught.code) {
            case 'transcription_missing_model':
                return m.transcription_settings_error_model()
            case 'transcription_invalid_base_url':
                return m.transcription_settings_error_base_url()
            case 'transcription_missing_api_key':
                return m.assistant_settings_error_api_key()
        }
    }
    return m.assistant_settings_save_failed()
}
