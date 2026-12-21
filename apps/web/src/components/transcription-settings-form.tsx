import { Button } from '@postdot/ui/components/button'
import { Disclosure } from '@postdot/ui/components/disclosure'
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
        maxSeconds: String(initial.maxSeconds),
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

    const parsedMaxSeconds = /^\d+$/.test(form.maxSeconds.trim())
        ? Number.parseInt(form.maxSeconds.trim(), 10)
        : Number.NaN
    const maxSecondsInvalid =
        !Number.isSafeInteger(parsedMaxSeconds) || parsedMaxSeconds < 10 || parsedMaxSeconds > 600

    const input = () => {
        const { apiKey, maxSeconds: _raw, ...rest } = form
        return {
            ...rest,
            maxSeconds: maxSecondsInvalid ? saved.maxSeconds : parsedMaxSeconds,
            ...(apiKey === undefined ? {} : { apiKey }),
        }
    }

    async function save(event: FormEvent) {
        event.preventDefault()
        if (form.enabled && maxSecondsInvalid) {
            setError(m.settings_limits_out_of_range())
            return
        }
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
                maxSeconds: String(value.maxSeconds),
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
                            <div className="divide-y divide-border/50 border-t border-border/50">
                                <SettingsRow
                                    htmlFor="transcription-provider"
                                    title={m.assistant_settings_provider()}
                                    control={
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
                                            <SelectTrigger
                                                id="transcription-provider"
                                                className="w-56 max-w-full">
                                                <SelectValue />
                                            </SelectTrigger>
                                            <SelectContent align="end">
                                                {transcriptionProviders.map(id => (
                                                    <SelectItem key={id} value={id}>
                                                        {transcriptionProviderLabels[id]()}
                                                    </SelectItem>
                                                ))}
                                            </SelectContent>
                                        </Select>
                                    }
                                />
                                {form.provider === 'openai-compatible' ? (
                                    <SettingsRow
                                        htmlFor="transcription-base-url"
                                        title={m.assistant_settings_base_url()}
                                        info={m.transcription_settings_base_url_hint()}
                                        control={
                                            <Input
                                                id="transcription-base-url"
                                                type="url"
                                                required
                                                className="w-64 max-w-full"
                                                value={form.baseUrl}
                                                onChange={event =>
                                                    update({ baseUrl: event.target.value })
                                                }
                                                autoComplete="off"
                                                placeholder="http://speaches:8000/v1"
                                            />
                                        }
                                    />
                                ) : null}
                                <SettingsRow
                                    align="start"
                                    htmlFor="transcription-api-key"
                                    title={m.assistant_settings_api_key()}
                                    info={
                                        form.provider === 'openai-compatible'
                                            ? m.assistant_settings_api_key_hint_server()
                                            : m.assistant_settings_api_key_hint()
                                    }
                                    control={
                                        <div className="flex w-64 max-w-full flex-col items-end gap-1">
                                            <Input
                                                id="transcription-api-key"
                                                type="password"
                                                required={
                                                    form.provider !== 'openai-compatible' &&
                                                    !keyKept
                                                }
                                                value={form.apiKey ?? ''}
                                                onChange={event =>
                                                    update({
                                                        apiKey: event.target.value || undefined,
                                                    })
                                                }
                                                autoComplete="new-password"
                                                placeholder={
                                                    keyKept
                                                        ? m.assistant_settings_api_key_saved()
                                                        : undefined
                                                }
                                            />
                                            {keyKept ? (
                                                <Button
                                                    type="button"
                                                    variant="ghost"
                                                    size="sm"
                                                    className="h-auto px-1.5 py-0.5 text-xs text-muted-foreground"
                                                    onClick={() => update({ apiKey: null })}>
                                                    {m.assistant_settings_api_key_remove()}
                                                </Button>
                                            ) : null}
                                        </div>
                                    }
                                />
                                <div className="px-4 py-3">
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
                                </div>
                                <SettingsRow
                                    htmlFor="transcription-language"
                                    title={m.transcription_settings_language_label()}
                                    control={
                                        <Select
                                            items={Object.fromEntries(
                                                languageOptions.map(([code, label]) => [
                                                    code,
                                                    label(),
                                                ])
                                            )}
                                            value={form.language}
                                            onValueChange={value => {
                                                if (value !== null) update({ language: value })
                                            }}>
                                            <SelectTrigger
                                                id="transcription-language"
                                                className="w-56 max-w-full">
                                                <SelectValue />
                                            </SelectTrigger>
                                            <SelectContent align="end">
                                                {languageOptions.map(([code, label]) => (
                                                    <SelectItem key={code || 'auto'} value={code}>
                                                        {label()}
                                                    </SelectItem>
                                                ))}
                                            </SelectContent>
                                        </Select>
                                    }
                                />
                                <Disclosure
                                    open={maxSecondsInvalid ? true : undefined}
                                    summary={
                                        <span className="text-sm font-medium">
                                            {m.transcription_settings_vocabulary_label()} &amp;{' '}
                                            {m.assistant_settings_limits().toLowerCase()}
                                        </span>
                                    }
                                    summaryClassName="px-4 py-3">
                                    <div className="divide-y divide-border/50 border-t border-border/50">
                                        <SettingsRow
                                            htmlFor="transcription-vocabulary"
                                            title={m.transcription_settings_vocabulary_label()}
                                            description={m.transcription_settings_vocabulary_hint()}
                                            control={
                                                <Input
                                                    id="transcription-vocabulary"
                                                    maxLength={1000}
                                                    className="w-64 max-w-full"
                                                    value={form.vocabulary}
                                                    onChange={event =>
                                                        update({ vocabulary: event.target.value })
                                                    }
                                                    autoComplete="off"
                                                />
                                            }
                                        />
                                        <SettingsRow
                                            htmlFor="transcription-max-seconds"
                                            title={m.transcription_settings_max_seconds()}
                                            description={m.transcription_settings_max_seconds_hint()}
                                            control={
                                                <Input
                                                    id="transcription-max-seconds"
                                                    type="text"
                                                    inputMode="numeric"
                                                    autoComplete="off"
                                                    className="w-24 text-right tabular-nums"
                                                    aria-invalid={maxSecondsInvalid}
                                                    value={form.maxSeconds}
                                                    onChange={event =>
                                                        update({ maxSeconds: event.target.value })
                                                    }
                                                />
                                            }
                                        />
                                        {maxSecondsInvalid ? (
                                            <p
                                                role="alert"
                                                className="px-4 py-2.5 text-sm text-state-failed">
                                                {m.settings_limits_out_of_range()}
                                            </p>
                                        ) : null}
                                        <p className="px-4 py-3 text-xs text-muted-foreground">
                                            {m.transcription_settings_privacy()}
                                        </p>
                                    </div>
                                </Disclosure>
                            </div>
                        ) : null}
                        {form.enabled ? (
                            <div className="border-t border-border px-4 py-3">
                                <Button
                                    type="button"
                                    size="sm"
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
                    <p role="alert" className="text-sm text-state-failed">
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
                    canSave={!form.enabled || !maxSecondsInvalid}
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
                            maxSeconds: String(saved.maxSeconds),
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
