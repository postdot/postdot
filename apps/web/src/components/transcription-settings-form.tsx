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
import {
    TranscriptionModelPicker,
    transcriptionProviderLabels,
    transcriptionProviders,
    type TranscriptionProvider,
} from '@/components/transcription-model-picker'
import { submitForm, UnsavedChangesBar } from '@/components/unsaved-changes-bar'
import { api, ApiError } from '@/lib/api'
import { useLanguage } from '@/lib/i18n'
import { formatMessageNumber } from '@/lib/message-number'
import * as m from '@/paraglide/messages.js'

type TranscriptionSettings = Awaited<ReturnType<typeof api.getTranscriptionSettings>>

const queryKey = ['installation-transcription'] as const

const languageOptions = [
    ['', () => m.transcription_settings_language_auto_label()],
    ['en', () => 'English'],
    ['fr', () => 'Français'],
    ['es', () => 'Español'],
    ['de', () => 'Deutsch'],
    ['it', () => 'Italiano'],
    ['pt', () => 'Português'],
    ['nl', () => 'Nederlands'],
    ['pl', () => 'Polski'],
    ['ja', () => '日本語'],
    ['zh', () => '中文'],
    ['ko', () => '한국어'],
    ['ar', () => 'العربية'],
    ['ru', () => 'Русский'],
    ['tr', () => 'Türkçe'],
] as const

function sameOrigin(left: string, right: string): boolean {
    try {
        return new URL(left.trim()).origin === new URL(right.trim()).origin
    } catch {
        return false
    }
}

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
        language: initial.language ?? '',
        vocabulary: initial.vocabulary ?? '',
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
                language: value.language ?? '',
                vocabulary: value.vocabulary ?? '',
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
                                            transcriptionProviders.map(id => [
                                                id,
                                                transcriptionProviderLabels[id](),
                                            ])
                                        )}
                                        value={form.provider}
                                        onValueChange={value => {
                                            if (value === null) return
                                            const nextProvider = value as TranscriptionProvider
                                            update({
                                                provider: nextProvider,
                                                ...(nextProvider !== form.provider
                                                    ? { model: '' }
                                                    : {}),
                                            })
                                        }}>
                                        <SelectTrigger id="transcription-provider">
                                            <SelectValue />
                                        </SelectTrigger>
                                        <SelectContent align="start">
                                            {transcriptionProviders.map(id => (
                                                <SelectItem key={id} value={id}>
                                                    {transcriptionProviderLabels[id]()}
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
                                <TranscriptionModelPicker
                                    id="transcription-model"
                                    provider={form.provider}
                                    baseUrl={form.baseUrl}
                                    apiKey={form.apiKey}
                                    keyKept={keyKept}
                                    value={form.model}
                                    disabled={pending !== null}
                                    onChange={model => update({ model })}
                                />
                                <Field>
                                    <FieldLabel htmlFor="transcription-language">
                                        {m.transcription_settings_language_label()}
                                    </FieldLabel>
                                    <Select
                                        items={Object.fromEntries(
                                            languageOptions.map(([code, label]) => [code, label()])
                                        )}
                                        value={form.language}
                                        onValueChange={value => {
                                            if (value !== null) update({ language: value })
                                        }}>
                                        <SelectTrigger id="transcription-language">
                                            <SelectValue />
                                        </SelectTrigger>
                                        <SelectContent align="start">
                                            {languageOptions.map(([code, label]) => (
                                                <SelectItem key={code || 'auto'} value={code}>
                                                    {label()}
                                                </SelectItem>
                                            ))}
                                        </SelectContent>
                                    </Select>
                                </Field>
                                <Field>
                                    <FieldLabel htmlFor="transcription-vocabulary">
                                        {m.transcription_settings_vocabulary_label()}
                                    </FieldLabel>
                                    <Input
                                        id="transcription-vocabulary"
                                        maxLength={1000}
                                        value={form.vocabulary}
                                        onChange={event =>
                                            update({ vocabulary: event.target.value })
                                        }
                                        autoComplete="off"
                                    />
                                    <FieldDescription>
                                        {m.transcription_settings_vocabulary_hint()}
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
                            language: saved.language ?? '',
                            vocabulary: saved.vocabulary ?? '',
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
