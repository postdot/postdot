import * as m from '@/paraglide/messages.js'

/** Formats Postdot accepts, in the order browsers record them best. */
const recorderTypes = ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/webm', 'audio/mp4']

/** The first recording format this browser supports, or none to use its default. */
export function recorderMimeType(supported: (type: string) => boolean): string | undefined {
    return recorderTypes.find(type => supported(type))
}

export function formatRecordingTime(seconds: number): string {
    const whole = Math.max(0, Math.floor(seconds))
    return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`
}

/** A plain sentence for a refused or failed transcription request. */
export function dictationErrorMessage(status: number): string {
    switch (status) {
        case 413:
            return m.assistant_dictation_too_long()
        case 415:
            return m.assistant_dictation_unsupported()
        case 429:
            return m.assistant_dictation_busy()
        case 404:
            return m.assistant_dictation_off()
        case 503:
            return m.assistant_dictation_unavailable()
        default:
            return m.assistant_dictation_failed()
    }
}
