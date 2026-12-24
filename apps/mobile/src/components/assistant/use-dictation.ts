import { requestRecordingPermissionsAsync, setAudioModeAsync, useAudioRecorder } from 'expo-audio'
import { File } from 'expo-file-system'
import { useEffect, useRef, useState } from 'react'

import { authHeaders, fetchWithTimeout, type SharedConnection } from '../../lib/api'

export type DictationProblem = 'refused' | 'silent' | 'failed'
export type DictationStep = 'off' | 'recording' | 'reading'

const BARS = 28

/** Small and clear enough for speech, in a format every transcription service reads. */
const SPEECH = {
    extension: '.m4a',
    sampleRate: 44_100,
    numberOfChannels: 1,
    bitRate: 64_000,
    isMeteringEnabled: true,
    android: { outputFormat: 'mpeg4', audioEncoder: 'aac' },
    ios: { outputFormat: 'aac ', audioQuality: 64 },
    web: {},
} as const

/**
 * Speech written down by the transcription service the administrator chose. The recording is
 * sent once and deleted from the phone.
 */
export function useDictation({
    connection,
    maxSeconds,
    onText,
    onProblem,
}: {
    readonly connection: SharedConnection | null
    readonly maxSeconds: number
    readonly onText: (text: string) => void
    readonly onProblem: (problem: DictationProblem) => void
}) {
    const recorder = useAudioRecorder(SPEECH)
    const [step, setStep] = useState<DictationStep>('off')
    const [levels, setLevels] = useState<readonly number[]>([])
    const [seconds, setSeconds] = useState(0)
    const finish = useRef<() => void>(() => undefined)

    async function start() {
        if (step !== 'off' || connection === null) return
        try {
            const { granted } = await requestRecordingPermissionsAsync()
            if (!granted) return onProblem('refused')
            await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true })
            await recorder.prepareToRecordAsync()
            recorder.record()
            setLevels([])
            setSeconds(0)
            setStep('recording')
        } catch {
            onProblem('failed')
        }
    }

    async function end(): Promise<File | null> {
        await recorder.stop().catch(() => undefined)
        await setAudioModeAsync({ allowsRecording: false }).catch(() => undefined)
        return recorder.uri === null ? null : new File(recorder.uri)
    }

    async function cancel() {
        const file = await end()
        setStep('off')
        if (file?.exists) file.delete()
    }

    async function write() {
        if (connection === null) return
        setStep('reading')
        const file = await end()
        try {
            if (file === null) throw new Error('Nothing was recorded')
            const response = await fetchWithTimeout(
                fetch,
                `${connection.serverUrl}/api/assistant/transcriptions`,
                {
                    method: 'POST',
                    credentials: 'omit',
                    redirect: 'error',
                    headers: {
                        ...authHeaders(connection.credentials),
                        'content-type': 'audio/mp4',
                    },
                    body: await file.bytes(),
                },
                75_000
            )
            if (!response.ok) throw new Error(`Not transcribed (${response.status})`)
            const { text } = (await response.json()) as { readonly text?: string }
            if (text === undefined || text.trim() === '') onProblem('silent')
            else onText(text.trim())
        } catch {
            onProblem('failed')
        } finally {
            if (file?.exists) file.delete()
            setStep('off')
        }
    }
    finish.current = () => void write()

    useEffect(() => {
        if (step !== 'recording') return
        const since = Date.now()
        const timer = setInterval(() => {
            const now = recorder.getStatus()
            // From a whisper to a raised voice, on a scale of 0 to 1.
            const level = Math.min(1, Math.max(0, ((now.metering ?? -60) + 50) / 45))
            setLevels(before => [...before.slice(1 - BARS), level])
            const elapsed = Math.floor((Date.now() - since) / 1000)
            setSeconds(elapsed)
            if (elapsed >= maxSeconds) finish.current()
        }, 120)
        return () => clearInterval(timer)
    }, [step, recorder, maxSeconds])

    return { step, levels, seconds, start, cancel, write }
}
