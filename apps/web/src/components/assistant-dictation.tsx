import { Button } from '@postdot/ui/components/button'
import { IconButton } from '@postdot/ui/components/icon-button'
import { MicrophoneIcon } from '@solar-icons/react/linear/microphone'
import { StopIcon } from '@solar-icons/react/linear/stop'
import { useEffect, useRef, useState } from 'react'

import {
    dictationErrorMessage,
    formatRecordingTime,
    recorderMimeType,
} from '@/lib/assistant-dictation'
import * as m from '@/paraglide/messages.js'

type Phase = 'idle' | 'starting' | 'recording' | 'transcribing'

/**
 * Dictation in the assistant composer (SPEC-019). The browser records with MediaRecorder and
 * Postdot sends the audio to the transcription model the administrator enabled. The browser's
 * own speech recognition is never used: it would send the audio to a third party.
 */
export function AssistantDictation({
    maxSeconds,
    disabled,
    onText,
    onError,
}: {
    readonly maxSeconds: number
    readonly disabled: boolean
    readonly onText: (text: string) => void
    readonly onError: (message: string | undefined) => void
}) {
    const [phase, setPhase] = useState<Phase>('idle')
    const [elapsed, setElapsed] = useState(0)
    const recorder = useRef<MediaRecorder | null>(null)
    const stream = useRef<MediaStream | null>(null)
    const chunks = useRef<Blob[]>([])
    const discard = useRef(false)
    const timer = useRef<ReturnType<typeof setInterval> | undefined>(undefined)
    const upload = useRef<AbortController | null>(null)
    const stopButton = useRef<HTMLButtonElement>(null)

    function release() {
        clearInterval(timer.current)
        stream.current?.getTracks().forEach(track => track.stop())
        stream.current = null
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
        const type = recorderMimeType(type => MediaRecorder.isTypeSupported(type))
        const next = new MediaRecorder(media, {
            ...(type ? { mimeType: type } : {}),
            audioBitsPerSecond: 64_000,
        })
        stream.current = media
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
            if (seconds >= maxSeconds && next.state === 'recording') next.stop()
        }, 250)
        next.start()
        setPhase('recording')
    }

    function stop(keep: boolean) {
        discard.current = !keep
        if (recorder.current?.state === 'recording') recorder.current.stop()
    }

    if (phase === 'recording')
        return (
            <div
                className="flex items-center gap-2"
                onKeyDown={event => {
                    if (event.key !== 'Escape') return
                    event.preventDefault()
                    event.stopPropagation()
                    stop(false)
                }}>
                <span className="flex shrink-0 items-center gap-1.5 text-xs" role="status">
                    <span aria-hidden="true" className="size-2 rounded-full bg-destructive" />
                    <span className="max-sm:sr-only">{m.assistant_dictation_recording()}</span>
                </span>
                <span
                    aria-hidden="true"
                    className="shrink-0 text-xs whitespace-nowrap text-muted-foreground tabular-nums">
                    {formatRecordingTime(elapsed)} / {formatRecordingTime(maxSeconds)}
                </span>
                <Button
                    ref={stopButton}
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => stop(true)}>
                    <StopIcon aria-hidden="true" />
                    {m.assistant_dictation_stop()}
                </Button>
                <Button type="button" size="sm" variant="ghost" onClick={() => stop(false)}>
                    {m.common_cancel()}
                </Button>
            </div>
        )
    if (phase === 'transcribing')
        return (
            <span className="text-xs text-muted-foreground" role="status">
                {m.assistant_dictation_transcribing()}
            </span>
        )
    return (
        <IconButton
            type="button"
            variant="ghost"
            size="icon"
            label={m.assistant_dictate()}
            disabled={disabled || phase === 'starting'}
            onClick={() => void start()}>
            <MicrophoneIcon aria-hidden="true" />
        </IconButton>
    )
}
