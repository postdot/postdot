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
import { IconButton } from '@postdot/ui/components/icon-button'
import { Input } from '@postdot/ui/components/input'
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from '@postdot/ui/components/select'
import { CloseIcon } from '@solar-icons/react/linear/close'
import { MicrophoneIcon } from '@solar-icons/react/linear/microphone'
import { StopIcon } from '@solar-icons/react/linear/stop'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState, type FormEvent } from 'react'

import { AssistantGesture } from '@/components/assistant-gesture'
import { useAssistantWorkspace } from '@/components/assistant-workspace-context'
import {
    TranscriptionModelPicker,
    transcriptionProviderLabels,
    transcriptionProviders,
    type TranscriptionProvider,
} from '@/components/transcription-model-picker'
import { api, ApiError } from '@/lib/api'
import {
    dictationErrorMessage,
    formatRecordingTime,
    recorderMimeType,
} from '@/lib/assistant-dictation'
import { assistantSettingsHref } from '@/lib/assistant-settings-location'
import { useDashboardGlobal } from '@/lib/dashboard-context'
import { formatMessageNumber } from '@/lib/message-number'
import { getModifierKey } from '@/lib/shortcuts'
import { playSoundCue } from '@/lib/sound-cues'
import { useReducedMotion } from '@/lib/use-reduced-motion'
import * as m from '@/paraglide/messages.js'

type Phase = 'idle' | 'starting' | 'recording' | 'transcribing'
type TranscriptionSettings = Awaited<ReturnType<typeof api.getTranscriptionSettings>>

const transcriptionQueryKey = ['installation-transcription'] as const
const WAVEFORM_BAR_COUNT = 24
const WAVEFORM_REST_HEIGHTS = Array.from({ length: WAVEFORM_BAR_COUNT }, (_, index) => {
    const center = (WAVEFORM_BAR_COUNT - 1) / 2
    const distance = Math.abs(index - center) / center
    return Math.round(18 + (1 - distance) * 18)
})

function DictationWaveform({ stream }: { readonly stream: MediaStream | null }) {
    const reduceMotion = useReducedMotion()
    const barsRef = useRef<(HTMLSpanElement | null)[]>([])

    useEffect(() => {
        if (stream === null || reduceMotion) return
        const AudioCtx =
            typeof window === 'undefined'
                ? undefined
                : (window.AudioContext ??
                  (window as unknown as { webkitAudioContext?: typeof AudioContext })
                      .webkitAudioContext)
        if (AudioCtx === undefined) return

        let context: AudioContext | null = null
        let frameId = 0
        try {
            context = new AudioCtx()
            const source = context.createMediaStreamSource(stream)
            const analyser = context.createAnalyser()
            analyser.fftSize = 128
            analyser.smoothingTimeConstant = 0.72
            source.connect(analyser)
            const bins = new Uint8Array(analyser.frequencyBinCount)

            const tick = () => {
                analyser.getByteFrequencyData(bins)
                const half = WAVEFORM_BAR_COUNT / 2
                for (let index = 0; index < WAVEFORM_BAR_COUNT; index += 1) {
                    const bar = barsRef.current[index]
                    if (bar === null || bar === undefined) continue
                    // Mirror lower speech frequencies outward from the center for a balanced pill.
                    const mirrored = Math.floor(Math.abs(index - half + 0.5))
                    const binIndex = Math.min(bins.length - 1, mirrored + 1)
                    const level = (bins[binIndex] ?? 0) / 255
                    const envelope = 1 - (mirrored / half) * 0.45
                    const heightPercent = Math.round(16 + Math.min(1, level * 1.45) * 84 * envelope)
                    bar.style.height = `${heightPercent}%`
                }
                frameId = window.requestAnimationFrame(tick)
            }
            frameId = window.requestAnimationFrame(tick)
        } catch {
            // Fall back to calm rest bars if audio analysis is unavailable.
        }
        return () => {
            if (frameId !== 0) window.cancelAnimationFrame(frameId)
            if (context !== null) void context.close().catch(() => {})
        }
    }, [reduceMotion, stream])

    return (
        <span
            aria-hidden="true"
            data-dictation-waveform="true"
            className="flex h-6 items-center gap-[2px] rounded-md border border-border/70 bg-surface-inset px-2.5">
            {WAVEFORM_REST_HEIGHTS.map((restHeight, index) => (
                <span
                    key={index}
                    ref={element => {
                        barsRef.current[index] = element
                    }}
                    style={{ height: `${restHeight}%` }}
                    className="w-[2px] rounded-full bg-foreground/85 transition-[height] duration-75"
                />
            ))}
        </span>
    )
}

function sameOrigin(left: string, right: string): boolean {
    try {
        return new URL(left.trim()).origin === new URL(right.trim()).origin
    } catch {
        return false
    }
}

function transcriptionFailure(caught: unknown): string {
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

/**
 * Dictation in the assistant composer (SPEC-019). The microphone button is always visible:
 * when transcription is configured it records with MediaRecorder and sends audio to the
 * installation's transcription model; when unconfigured it opens a setup dialog tailored to
 * the user's role. Browser speech recognition is never used.
 */
export function AssistantDictation({
    transcription,
    projectId,
    disabled,
    onText,
    onError,
    onActiveChange,
}: {
    readonly transcription: { readonly maxSeconds: number } | undefined
    readonly projectId: string | null
    readonly disabled: boolean
    readonly onText: (text: string) => void
    readonly onError: (message: string | undefined) => void
    readonly onActiveChange?: (active: boolean) => void
}) {
    const [phase, setPhase] = useState<Phase>('idle')
    const [elapsed, setElapsed] = useState(0)
    const [setupOpen, setSetupOpen] = useState(false)
    const [activeStream, setActiveStream] = useState<MediaStream | null>(null)
    const recorder = useRef<MediaRecorder | null>(null)
    const stream = useRef<MediaStream | null>(null)
    const chunks = useRef<Blob[]>([])
    const discard = useRef(false)
    const timer = useRef<ReturnType<typeof setInterval> | undefined>(undefined)
    const upload = useRef<AbortController | null>(null)
    const stopButton = useRef<HTMLButtonElement>(null)
    const phaseRef = useRef<Phase>(phase)
    phaseRef.current = phase
    const startRef = useRef<() => Promise<void>>(async () => {})
    const stopRef = useRef<(keep: boolean) => void>(() => {})
    const maxSeconds = transcription?.maxSeconds ?? 120
    const shortcutLabel = `${getModifierKey()}⇧D`

    useEffect(() => {
        onActiveChange?.(phase === 'recording' || phase === 'transcribing')
    }, [phase, onActiveChange])

    function release() {
        clearInterval(timer.current)
        stream.current?.getTracks().forEach(track => track.stop())
        stream.current = null
        setActiveStream(null)
        recorder.current = null
    }

    useEffect(
        () => () => {
            discard.current = true
            if (recorder.current?.state === 'recording') recorder.current.stop()
            release()
            upload.current?.abort()
        },
        []
    )

    useEffect(() => {
        if (phase === 'recording') stopButton.current?.focus()
    }, [phase])

    // Ctrl+Shift+D (Cmd+Shift+D on macOS) toggles dictation from anywhere in the
    // assistant composer; Escape cancels an active recording.
    useEffect(() => {
        if (disabled) return
        const onKeyDown = (event: KeyboardEvent) => {
            if (event.key === 'Escape' && phaseRef.current === 'recording') {
                event.preventDefault()
                event.stopPropagation()
                stopRef.current(false)
                return
            }
            if (
                event.shiftKey &&
                (event.ctrlKey || event.metaKey) &&
                !event.altKey &&
                event.key.toLowerCase() === 'd'
            ) {
                if (phaseRef.current === 'idle') {
                    event.preventDefault()
                    void startRef.current()
                } else if (phaseRef.current === 'recording') {
                    event.preventDefault()
                    stopRef.current(true)
                }
            }
        }
        window.addEventListener('keydown', onKeyDown)
        return () => window.removeEventListener('keydown', onKeyDown)
    }, [disabled])

    async function transcribe(audio: Blob) {
        setPhase('transcribing')
        const controller = new AbortController()
        upload.current = controller
        try {
            const response = await fetch('/api/assistant/transcriptions', {
                method: 'POST',
                credentials: 'same-origin',
                headers: { 'content-type': audio.type || 'audio/webm' },
                body: audio,
                signal: controller.signal,
            })
            if (!response.ok) {
                onError(dictationErrorMessage(response.status))
                return
            }
            const { text } = (await response.json()) as { text: string }
            if (text.trim() === '') onError(m.assistant_dictation_no_speech())
            else onText(text.trim())
        } catch {
            if (!controller.signal.aborted) onError(m.assistant_dictation_failed())
        } finally {
            upload.current = null
            setPhase('idle')
        }
    }

    async function start() {
        onError(undefined)
        if (!transcription) {
            setSetupOpen(true)
            return
        }
        if (typeof MediaRecorder === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
            onError(m.assistant_dictation_unsupported())
            return
        }
        setPhase('starting')
        let media: MediaStream
        try {
            media = await navigator.mediaDevices.getUserMedia({ audio: true })
        } catch (error) {
            setPhase('idle')
            onError(
                error instanceof DOMException && error.name === 'NotFoundError'
                    ? m.assistant_dictation_no_microphone()
                    : m.assistant_dictation_denied()
            )
            return
        }
        const type = recorderMimeType(candidate => MediaRecorder.isTypeSupported(candidate))
        const next = new MediaRecorder(media, {
            ...(type ? { mimeType: type } : {}),
            audioBitsPerSecond: 64_000,
        })
        stream.current = media
        setActiveStream(media)
        recorder.current = next
        chunks.current = []
        discard.current = false
        next.addEventListener('dataavailable', event => {
            if (event.data.size > 0) chunks.current.push(event.data)
        })
        next.addEventListener('stop', () => {
            const audio = new Blob(chunks.current, { type: next.mimeType || type || 'audio/webm' })
            chunks.current = []
            release()
            if (discard.current) setPhase('idle')
            else if (audio.size === 0) {
                setPhase('idle')
                onError(m.assistant_dictation_no_speech())
            } else void transcribe(audio)
        })
        const started = Date.now()
        setElapsed(0)
        timer.current = setInterval(() => {
            const seconds = Math.floor((Date.now() - started) / 1000)
            setElapsed(seconds)
            // The limit the administrator set; the server bounds the size the same way.
            if (seconds >= transcription.maxSeconds && next.state === 'recording') {
                playSoundCue('dictation-stop')
                next.stop()
            }
        }, 250)
        next.start()
        setPhase('recording')
        playSoundCue('dictation-start')
    }

    function stop(keep: boolean) {
        discard.current = !keep
        if (recorder.current?.state === 'recording') {
            playSoundCue('dictation-stop')
            recorder.current.stop()
        }
    }

    startRef.current = start
    stopRef.current = stop

    if (phase === 'recording')
        return (
            <>
                <div
                    role="status"
                    aria-label={m.assistant_dictation_recording()}
                    className="absolute -top-12 left-1/2 z-20 flex -translate-x-1/2 items-center gap-2 rounded-md border border-border/80 bg-surface-raised/95 px-3 py-1.5 shadow-overlay backdrop-blur-sm"
                    onKeyDown={event => {
                        if (event.key !== 'Escape') return
                        event.preventDefault()
                        event.stopPropagation()
                        stop(false)
                    }}>
                    <AssistantGesture
                        gesture="listening"
                        className="[--gesture-hole:var(--surface-raised)]"
                    />
                    <span aria-hidden="true" className="text-xs whitespace-nowrap max-sm:hidden">
                        {m.assistant_dictation_recording()}
                    </span>
                    <DictationWaveform stream={activeStream} />
                    <span
                        aria-hidden="true"
                        className="shrink-0 text-xs whitespace-nowrap text-muted-foreground tabular-nums">
                        {formatRecordingTime(elapsed)} / {formatRecordingTime(maxSeconds)}
                    </span>
                    <IconButton
                        type="button"
                        size="icon-xs"
                        variant="ghost"
                        label={m.common_cancel()}
                        className="rounded-md text-muted-foreground hover:text-foreground"
                        onClick={() => stop(false)}>
                        <CloseIcon aria-hidden="true" />
                    </IconButton>
                </div>
                <IconButton
                    ref={stopButton}
                    type="button"
                    size="icon"
                    variant="ghost"
                    label={m.assistant_dictation_stop()}
                    className="rounded-md text-destructive-foreground hover:bg-destructive/10 hover:text-destructive-foreground"
                    onClick={() => stop(true)}>
                    <StopIcon aria-hidden="true" />
                </IconButton>
            </>
        )
    if (phase === 'transcribing')
        return (
            <span className="flex items-center gap-2 text-xs text-muted-foreground" role="status">
                <AssistantGesture
                    gesture="writing"
                    className="w-7 [--gesture-hole:var(--surface-field)]"
                />
                {m.assistant_dictation_transcribing()}
            </span>
        )
    return (
        <>
            <IconButton
                shortcut={shortcutLabel}
                type="button"
                variant="ghost"
                size="icon"
                label={m.assistant_dictate()}
                aria-keyshortcuts="Control+Shift+D Meta+Shift+D"
                disabled={disabled || phase === 'starting'}
                className="rounded-md text-muted-foreground hover:bg-surface-hover hover:text-foreground"
                onClick={() => void start()}>
                <MicrophoneIcon aria-hidden="true" />
            </IconButton>
            <DictationSetupDialog
                open={setupOpen}
                onOpenChange={setSetupOpen}
                projectId={projectId}
            />
        </>
    )
}

function DictationSetupDialog({
    open,
    onOpenChange,
    projectId,
}: {
    readonly open: boolean
    readonly onOpenChange: (open: boolean) => void
    readonly projectId: string | null
}) {
    const { isInstanceAdmin, selectedWorkspaceId } = useDashboardGlobal()
    const { showStudio, invalidateStatus, refreshStatus } = useAssistantWorkspace()
    const queryClient = useQueryClient()
    const settingsQuery = useQuery({
        queryKey: transcriptionQueryKey,
        queryFn: api.getTranscriptionSettings,
        enabled: open && isInstanceAdmin,
    })

    const settingsHref = `${assistantSettingsHref(projectId, selectedWorkspaceId, 'assistant')}#transcription-settings-title`

    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent size="form" className="flex max-h-[calc(100dvh-4rem)] flex-col">
                <DialogHeader className="shrink-0">
                    <DialogTitle>{m.assistant_dictation_setup_title()}</DialogTitle>
                    <DialogDescription>
                        {m.assistant_dictation_setup_description()}
                    </DialogDescription>
                </DialogHeader>
                {!isInstanceAdmin ? (
                    <div className="min-h-0 flex-1 space-y-3 overflow-y-auto py-1 text-sm text-muted-foreground">
                        <p>{m.assistant_dictation_setup_member()}</p>
                        <p>{m.transcription_settings_privacy()}</p>
                    </div>
                ) : settingsQuery.isPending ? (
                    <>
                        <p className="py-4 text-sm text-muted-foreground" role="status">
                            {m.common_loading()}
                        </p>
                        <DialogFooter className="shrink-0">
                            <Button
                                type="button"
                                variant="ghost"
                                onClick={() => onOpenChange(false)}>
                                {m.common_cancel()}
                            </Button>
                        </DialogFooter>
                    </>
                ) : settingsQuery.isError ? (
                    <>
                        <div className="space-y-3 py-2">
                            <p role="alert" className="text-sm text-destructive-foreground">
                                {m.transcription_settings_load_failed()}
                            </p>
                        </div>
                        <DialogFooter className="shrink-0">
                            <Button
                                type="button"
                                variant="ghost"
                                onClick={() => onOpenChange(false)}>
                                {m.common_close()}
                            </Button>
                            <Button
                                type="button"
                                variant="outline"
                                onClick={() => void settingsQuery.refetch()}>
                                {m.common_retry()}
                            </Button>
                        </DialogFooter>
                    </>
                ) : (
                    <DictationSetupAdminForm
                        key={`${settingsQuery.data.provider}:${settingsQuery.data.baseUrl}:${settingsQuery.data.model}:${settingsQuery.data.maxSeconds}:${settingsQuery.data.hasApiKey}`}
                        initial={settingsQuery.data}
                        settingsHref={settingsHref}
                        onOpenSettings={() => {
                            onOpenChange(false)
                            void showStudio(settingsHref)
                        }}
                        onClose={() => onOpenChange(false)}
                        onSaved={async value => {
                            queryClient.setQueryData(transcriptionQueryKey, value)
                            await invalidateStatus()
                            await refreshStatus()
                            onOpenChange(false)
                        }}
                    />
                )}
            </DialogContent>
        </Dialog>
    )
}

function DictationSetupAdminForm({
    initial,
    settingsHref,
    onOpenSettings,
    onClose,
    onSaved,
}: {
    readonly initial: TranscriptionSettings
    readonly settingsHref: string
    readonly onOpenSettings: () => void
    readonly onClose: () => void
    readonly onSaved: (value: TranscriptionSettings) => Promise<void>
}) {
    const [form, setForm] = useState(() => ({
        provider: initial.provider,
        baseUrl: initial.baseUrl,
        model: initial.model,
        maxSeconds: String(initial.maxSeconds),
        apiKey: undefined as string | null | undefined,
    }))
    const [pending, setPending] = useState<'save' | 'test' | null>(null)
    const [notice, setNotice] = useState<string | null>(null)
    const [error, setError] = useState<string | null>(null)

    function update(patch: Partial<typeof form>) {
        setForm(previous => ({ ...previous, ...patch }))
        setNotice(null)
        setError(null)
    }

    const parsedMaxSeconds = Number.parseInt(form.maxSeconds.trim(), 10)
    const maxSecondsInvalid =
        form.maxSeconds.trim() === '' ||
        !Number.isSafeInteger(parsedMaxSeconds) ||
        parsedMaxSeconds < 10 ||
        parsedMaxSeconds > 600

    const payload = () => {
        const { apiKey, maxSeconds: _raw, ...rest } = form
        return {
            enabled: true,
            ...rest,
            maxSeconds: maxSecondsInvalid ? initial.maxSeconds : parsedMaxSeconds,
            ...(apiKey === undefined ? {} : { apiKey }),
        }
    }

    async function handleSave(event: FormEvent) {
        event.preventDefault()
        if (maxSecondsInvalid) {
            setError(m.settings_limits_out_of_range())
            return
        }
        setPending('save')
        setError(null)
        setNotice(null)
        try {
            const value = await api.saveTranscriptionSettings(payload())
            await onSaved(value)
        } catch (caught) {
            setError(transcriptionFailure(caught))
        } finally {
            setPending(null)
        }
    }

    async function handleTest() {
        setPending('test')
        setError(null)
        setNotice(null)
        try {
            const result = await api.testTranscriptionSettings(payload())
            if (result.ok) {
                setNotice(
                    m.transcription_settings_test_ok({
                        seconds: formatMessageNumber(result.latencyMs / 1000, undefined, {
                            minimumFractionDigits: 1,
                            maximumFractionDigits: 1,
                        }),
                    })
                )
            } else {
                setError(m.transcription_settings_test_failed({ detail: result.message }))
            }
        } catch (caught) {
            setError(transcriptionFailure(caught))
        } finally {
            setPending(null)
        }
    }

    const keyKept =
        initial.hasApiKey &&
        form.apiKey !== null &&
        form.provider === initial.provider &&
        (form.provider !== 'openai-compatible' || sameOrigin(form.baseUrl, initial.baseUrl))

    return (
        <form
            id="dictation-setup-form"
            className="flex min-h-0 flex-1 flex-col gap-4"
            onSubmit={event => void handleSave(event)}>
            <fieldset
                disabled={pending !== null}
                className="min-h-0 flex-1 space-y-4 overflow-y-auto pe-1">
                <Field>
                    <FieldLabel htmlFor="dictation-setup-provider">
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
                                ...(nextProvider !== form.provider ? { model: '' } : {}),
                            })
                        }}>
                        <SelectTrigger id="dictation-setup-provider">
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
                        <FieldLabel htmlFor="dictation-setup-base-url">
                            {m.assistant_settings_base_url()}
                        </FieldLabel>
                        <Input
                            id="dictation-setup-base-url"
                            type="url"
                            required
                            value={form.baseUrl}
                            onChange={event => update({ baseUrl: event.target.value })}
                            autoComplete="off"
                            placeholder="http://speaches:8000/v1"
                        />
                        <FieldDescription>
                            {m.transcription_settings_base_url_hint()}
                        </FieldDescription>
                    </Field>
                ) : null}
                <Field>
                    <FieldLabel htmlFor="dictation-setup-api-key">
                        {m.assistant_settings_api_key()}
                    </FieldLabel>
                    <Input
                        id="dictation-setup-api-key"
                        type="password"
                        required={form.provider !== 'openai-compatible' && !keyKept}
                        value={form.apiKey ?? ''}
                        onChange={event => update({ apiKey: event.target.value || undefined })}
                        autoComplete="new-password"
                        placeholder={keyKept ? m.assistant_settings_api_key_saved() : undefined}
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
                    id="dictation-setup-model"
                    provider={form.provider}
                    baseUrl={form.baseUrl}
                    apiKey={form.apiKey}
                    keyKept={keyKept}
                    value={form.model}
                    disabled={pending !== null}
                    onChange={model => update({ model })}
                />
                <Field>
                    <FieldLabel htmlFor="dictation-setup-max-seconds">
                        {m.transcription_settings_max_seconds()}
                    </FieldLabel>
                    <Input
                        id="dictation-setup-max-seconds"
                        type="text"
                        inputMode="numeric"
                        autoComplete="off"
                        aria-invalid={maxSecondsInvalid}
                        value={form.maxSeconds}
                        onChange={event => update({ maxSeconds: event.target.value })}
                    />
                    <FieldDescription>
                        {m.transcription_settings_max_seconds_hint()}
                    </FieldDescription>
                </Field>
                <p className="text-xs text-muted-foreground">
                    {m.transcription_settings_privacy()}
                </p>
                {error ? (
                    <p role="alert" className="text-sm text-destructive-foreground">
                        {error}
                    </p>
                ) : null}
                {notice ? (
                    <p role="status" className="text-sm">
                        {notice}
                    </p>
                ) : null}
            </fieldset>
            <DialogFooter className="shrink-0 flex-wrap items-center justify-between gap-2 sm:justify-between">
                <a
                    href={settingsHref}
                    className="text-xs text-primary underline underline-offset-2"
                    onClick={event => {
                        if (
                            event.button ||
                            event.metaKey ||
                            event.ctrlKey ||
                            event.shiftKey ||
                            event.altKey
                        )
                            return
                        event.preventDefault()
                        onOpenSettings()
                    }}>
                    {m.assistant_open_settings()}
                </a>
                <div className="flex flex-wrap items-center gap-2">
                    <Button
                        type="button"
                        variant="outline"
                        disabled={pending !== null || form.model.trim() === ''}
                        onClick={() => void handleTest()}>
                        {pending === 'test'
                            ? m.assistant_settings_testing()
                            : m.assistant_settings_test()}
                    </Button>
                    <Button
                        type="button"
                        variant="ghost"
                        disabled={pending !== null}
                        onClick={onClose}>
                        {m.common_cancel()}
                    </Button>
                    <Button type="submit" disabled={pending !== null}>
                        {m.assistant_dictation_setup_save()}
                    </Button>
                </div>
            </DialogFooter>
        </form>
    )
}
