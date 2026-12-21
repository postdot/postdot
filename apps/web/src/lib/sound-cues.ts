export type SoundCueKind = 'dictation-start' | 'dictation-stop' | 'assistant-done' | 'notification'

const SOUND_CUES_KEY = 'postdot.sound-cues'
const BROWSER_NOTIFICATIONS_KEY = 'postdot.browser-notifications'

function storage(): Pick<Storage, 'getItem' | 'setItem'> | null {
    try {
        return globalThis.localStorage ?? null
    } catch {
        return null
    }
}

function readFlag(key: string, fallback: boolean): boolean {
    try {
        const raw = storage()?.getItem(key)
        if (raw === 'true') return true
        if (raw === 'false') return false
    } catch {
        // Storage may be unavailable; the default still applies.
    }
    return fallback
}

function writeFlag(key: string, enabled: boolean): void {
    try {
        storage()?.setItem(key, enabled ? 'true' : 'false')
    } catch {
        // The choice still applies for this visit when storage is unavailable.
    }
}

export function isSoundCuesEnabled(): boolean {
    return readFlag(SOUND_CUES_KEY, true)
}

export function setSoundCuesEnabled(enabled: boolean): void {
    writeFlag(SOUND_CUES_KEY, enabled)
}

export function isBrowserNotificationsEnabled(): boolean {
    return readFlag(BROWSER_NOTIFICATIONS_KEY, false)
}

export async function setBrowserNotificationsEnabled(enabled: boolean): Promise<boolean> {
    if (!enabled) {
        writeFlag(BROWSER_NOTIFICATIONS_KEY, false)
        return false
    }
    try {
        const NotificationCtor = globalThis.Notification
        if (typeof NotificationCtor === 'undefined') {
            writeFlag(BROWSER_NOTIFICATIONS_KEY, false)
            return false
        }
        const permission = await NotificationCtor.requestPermission()
        const granted = permission === 'granted'
        writeFlag(BROWSER_NOTIFICATIONS_KEY, granted)
        return granted
    } catch {
        writeFlag(BROWSER_NOTIFICATIONS_KEY, false)
        return false
    }
}

export function sendBrowserNotification(title: string, body?: string): void {
    if (!isBrowserNotificationsEnabled()) return
    try {
        const NotificationCtor = globalThis.Notification
        if (typeof NotificationCtor === 'undefined' || NotificationCtor.permission !== 'granted')
            return
        if (globalThis.document?.hidden !== true) return
        const notification =
            body === undefined ? new NotificationCtor(title) : new NotificationCtor(title, { body })
        notification.onclick = () => {
            try {
                ;(globalThis.window ?? globalThis).focus()
            } catch {
                // Focusing is best effort; the notification itself already helped.
            }
        }
    } catch {
        // Browser notifications are a courtesy; never let them break Studio.
    }
}

const CUES: Record<
    SoundCueKind,
    readonly { readonly frequency: number; readonly offset: number }[]
> = {
    'dictation-start': [
        { frequency: 659.25, offset: 0 },
        { frequency: 880, offset: 0.09 },
    ],
    'dictation-stop': [
        { frequency: 880, offset: 0 },
        { frequency: 659.25, offset: 0.09 },
    ],
    'assistant-done': [
        { frequency: 783.99, offset: 0 },
        { frequency: 1046.5, offset: 0.11 },
    ],
    notification: [{ frequency: 987.77, offset: 0 }],
}

let cachedContext: {
    readonly ctor: typeof AudioContext
    readonly context: AudioContext
} | null = null

function audioContextCtor(): typeof AudioContext | undefined {
    try {
        const ctor =
            globalThis.AudioContext ??
            (globalThis as unknown as { webkitAudioContext?: typeof AudioContext })
                .webkitAudioContext
        return typeof ctor === 'function' ? ctor : undefined
    } catch {
        return undefined
    }
}

/** Plays one soft synthesized chime. Silent when cues are off or audio is unavailable. */
export function playSoundCue(kind: SoundCueKind): void {
    if (!isSoundCuesEnabled()) return
    try {
        const ctor = audioContextCtor()
        if (ctor === undefined) return
        if (cachedContext === null || cachedContext.ctor !== ctor) {
            cachedContext = { ctor, context: new ctor() }
        }
        const context = cachedContext.context
        if (context.state === 'suspended') void context.resume().catch(() => {})
        const now = context.currentTime
        for (const note of CUES[kind]) {
            const oscillator = context.createOscillator()
            const gain = context.createGain()
            oscillator.type = 'sine'
            oscillator.frequency.value = note.frequency
            const start = now + note.offset
            const peak = kind === 'notification' ? 0.07 : 0.11
            gain.gain.setValueAtTime(0.0001, start)
            gain.gain.exponentialRampToValueAtTime(peak, start + 0.02)
            gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.28)
            oscillator.connect(gain)
            gain.connect(context.destination)
            oscillator.start(start)
            oscillator.stop(start + 0.3)
        }
    } catch {
        // Headless and restricted browsers simply stay quiet.
    }
}
