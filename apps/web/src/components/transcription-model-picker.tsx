import { Button } from '@postdot/ui/components/button'
import { Field, FieldDescription, FieldLabel } from '@postdot/ui/components/field'
import { IconButton } from '@postdot/ui/components/icon-button'
import { Input } from '@postdot/ui/components/input'
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from '@postdot/ui/components/select'
import { RefreshIcon } from '@solar-icons/react/linear/refresh'
import { useCallback, useEffect, useId, useRef, useState } from 'react'

import { api } from '@/lib/api'
import * as m from '@/paraglide/messages.js'

type TranscriptionSettings = Awaited<ReturnType<typeof api.getTranscriptionSettings>>
export type TranscriptionProvider = TranscriptionSettings['provider']

export const transcriptionProviderLabels: Record<TranscriptionProvider, () => string> = {
    'openai-compatible': m.transcription_settings_provider_compatible,
    openai: () => 'OpenAI',
    groq: () => 'Groq',
    mistral: () => 'Mistral',
}

export const transcriptionProviders = Object.keys(
    transcriptionProviderLabels
) as TranscriptionProvider[]

interface LiveModel {
    readonly id: string
    readonly recommended: boolean
}

function canQueryModels(options: {
    readonly provider: TranscriptionProvider
    readonly baseUrl: string
    readonly apiKey: string | null | undefined
    readonly keyKept: boolean
}): boolean {
    if (options.provider === 'openai-compatible') {
        const trimmed = options.baseUrl.trim()
        return /^https?:\/\/.+/i.test(trimmed)
    }
    return options.keyKept || (typeof options.apiKey === 'string' && options.apiKey.trim() !== '')
}

/**
 * Dynamic transcription model selector backed by the provider's live `/models`
 * endpoint. Never hardcodes model IDs: presents real models returned by the
 * provider when credentials are available, while always allowing manual entry
 * for gateways or servers that do not expose `/models`.
 */
export function TranscriptionModelPicker({
    id,
    provider,
    baseUrl,
    apiKey,
    keyKept,
    value,
    disabled,
    onChange,
}: {
    readonly id: string
    readonly provider: TranscriptionProvider
    readonly baseUrl: string
    readonly apiKey: string | null | undefined
    readonly keyKept: boolean
    readonly value: string
    readonly disabled?: boolean
    readonly onChange: (model: string) => void
}) {
    const datalistId = useId()
    const [models, setModels] = useState<readonly LiveModel[]>([])
    const [loading, setLoading] = useState(false)
    const [fetchError, setFetchError] = useState<string | null>(null)
    const [loadedOnce, setLoadedOnce] = useState(false)
    const requestToken = useRef(0)

    const ready = canQueryModels({ provider, baseUrl, apiKey, keyKept })

    const loadModels = useCallback(async () => {
        if (!ready) return
        const token = ++requestToken.current
        setLoading(true)
        setFetchError(null)
        try {
            const result = await api.listTranscriptionModels({
                provider,
                baseUrl: provider === 'openai-compatible' ? baseUrl.trim() : '',
                ...(apiKey === undefined ? {} : { apiKey }),
            })
            if (requestToken.current !== token) return
            setLoadedOnce(true)
            if (result.ok) {
                setModels(result.models)
            } else {
                setModels([])
                setFetchError(result.message)
            }
        } catch {
            if (requestToken.current !== token) return
            setModels([])
            setFetchError(m.transcription_settings_models_empty_note())
        } finally {
            if (requestToken.current === token) setLoading(false)
        }
    }, [apiKey, baseUrl, provider, ready])

    // Reset stale models when switching destination and auto-fetch once credentials exist.
    useEffect(() => {
        requestToken.current += 1
        setModels([])
        setFetchError(null)
        setLoadedOnce(false)
        if (!ready) return
        const timer = window.setTimeout(() => {
            void loadModels()
        }, 350)
        return () => window.clearTimeout(timer)
    }, [loadModels, ready])

    const hasLiveModels = models.length > 0
    const trimmedValue = value.trim()
    const selectItems = Object.fromEntries([
        ...models.map(item => [item.id, item.id] as const),
        ...(trimmedValue !== '' && !models.some(item => item.id === trimmedValue)
            ? [[trimmedValue, trimmedValue] as const]
            : []),
    ])

    return (
        <Field>
            <div className="flex items-center justify-between gap-2">
                <FieldLabel htmlFor={id}>{m.assistant_settings_model()}</FieldLabel>
                {ready ? (
                    <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        disabled={disabled || loading}
                        className="h-6 px-2 text-xs text-muted-foreground"
                        onClick={() => void loadModels()}>
                        <RefreshIcon
                            aria-hidden="true"
                            className={loading ? 'size-3.5 animate-spin' : 'size-3.5'}
                        />
                        {loading
                            ? m.transcription_settings_models_loading_label()
                            : m.transcription_settings_models_refresh_button()}
                    </Button>
                ) : null}
            </div>

            {hasLiveModels ? (
                <div className="space-y-2">
                    <Select
                        items={selectItems}
                        value={trimmedValue || null}
                        disabled={disabled}
                        onValueChange={next => {
                            if (next !== null) onChange(next)
                        }}>
                        <SelectTrigger id={id}>
                            <SelectValue placeholder={m.transcription_settings_error_model()} />
                        </SelectTrigger>
                        <SelectContent align="start">
                            {models.map(item => (
                                <SelectItem key={item.id} value={item.id}>
                                    {item.id}
                                </SelectItem>
                            ))}
                        </SelectContent>
                    </Select>
                    <Input
                        aria-label={m.assistant_settings_model()}
                        maxLength={200}
                        list={datalistId}
                        disabled={disabled}
                        value={value}
                        onChange={event => onChange(event.target.value)}
                        autoComplete="off"
                        placeholder={m.assistant_settings_model_hint_catalog()}
                        className="text-xs"
                    />
                    <datalist id={datalistId}>
                        {models.map(item => (
                            <option key={item.id} value={item.id} />
                        ))}
                    </datalist>
                </div>
            ) : (
                <div className="flex items-center gap-1.5">
                    <Input
                        id={id}
                        required
                        maxLength={200}
                        disabled={disabled}
                        value={value}
                        onChange={event => onChange(event.target.value)}
                        autoComplete="off"
                    />
                    {ready ? (
                        <IconButton
                            type="button"
                            variant="outline"
                            size="icon"
                            disabled={disabled || loading}
                            label={m.transcription_settings_models_refresh_button()}
                            onClick={() => void loadModels()}>
                            <RefreshIcon
                                aria-hidden="true"
                                className={loading ? 'animate-spin' : undefined}
                            />
                        </IconButton>
                    ) : null}
                </div>
            )}

            {fetchError ? (
                <FieldDescription className="text-state-attention">{fetchError}</FieldDescription>
            ) : loadedOnce && !hasLiveModels ? (
                <FieldDescription>{m.transcription_settings_models_empty_note()}</FieldDescription>
            ) : (
                <FieldDescription>
                    {hasLiveModels
                        ? m.assistant_settings_model_hint_catalog()
                        : m.transcription_settings_model_hint()}
                </FieldDescription>
            )}
        </Field>
    )
}
