import { afterEach, beforeEach, describe, expect, test } from 'bun:test'

import {
    isBrowserNotificationsEnabled,
    isSoundCuesEnabled,
    playSoundCue,
    sendBrowserNotification,
    setBrowserNotificationsEnabled,
    setSoundCuesEnabled,
} from './sound-cues'

interface FakeOscillator {
    frequency: { value: number }
    startedAt: number[]
    connections: number
}

class FakeAudioContext {
    static instances: FakeAudioContext[] = []
    static oscillators: FakeOscillator[] = []
    readonly state = 'running'
    readonly currentTime = 10
    readonly destination = {}
    constructor() {
        FakeAudioContext.instances.push(this)
    }
    createOscillator(): FakeOscillator & {
        connect: (node: unknown) => void
        start: (when: number) => void
        stop: (when: number) => void
    } {
        const oscillator: FakeOscillator & {
            connect: (node: unknown) => void
            start: (when: number) => void
            stop: (when: number) => void
        } = {
            frequency: { value: 0 },
            startedAt: [],
            connections: 0,
            connect: () => {
                oscillator.connections += 1
            },
            start: (when: number) => {
                oscillator.startedAt.push(when)
            },
            stop: () => {},
        }
        FakeAudioContext.oscillators.push(oscillator)
        return oscillator
    }
    createGain() {
        return {
            gain: {
                setValueAtTime: () => {},
                exponentialRampToValueAtTime: () => {},
            },
            connect: () => {},
        }
    }
    resume(): Promise<void> {
        return Promise.resolve()
    }
}

type Permission = NotificationPermission

class FakeNotification {
    static permission: Permission = 'granted'
    static requested = 0
    static nextPermission: Permission = 'granted'
    static instances: { title: string; body?: string; onclick: (() => void) | null }[] = []
    readonly title: string
    onclick: (() => void) | null = null
    constructor(title: string, options?: { body?: string }) {
        this.title = title
        FakeNotification.instances.push({ title, body: options?.body, onclick: null })
        const record = FakeNotification.instances.at(-1)!
        Object.defineProperty(this, 'onclick', {
            get: () => record.onclick,
            set: (value: (() => void) | null) => {
                record.onclick = value
            },
            configurable: true,
        })
    }
    static async requestPermission(): Promise<Permission> {
        FakeNotification.requested += 1
        FakeNotification.permission = FakeNotification.nextPermission
        return FakeNotification.nextPermission
    }
}

const KEYS = ['localStorage', 'AudioContext', 'Notification', 'document', 'window'] as const
const saved = new Map<string, PropertyDescriptor | undefined>()

function memoryStorage(initial: Record<string, string> = {}) {
    const values = new Map(Object.entries(initial))
    return {
        getItem: (key: string) => values.get(key) ?? null,
        setItem: (key: string, value: string) => void values.set(key, value),
        values,
    }
}

let store = memoryStorage()
let focused = 0
let hidden = false

function install() {
    for (const key of KEYS) saved.set(key, Object.getOwnPropertyDescriptor(globalThis, key))
    Object.defineProperty(globalThis, 'localStorage', { value: store, configurable: true })
    Object.defineProperty(globalThis, 'AudioContext', {
        value: FakeAudioContext,
        configurable: true,
    })
    Object.defineProperty(globalThis, 'Notification', {
        value: FakeNotification,
        configurable: true,
    })
    Object.defineProperty(globalThis, 'document', {
        value: {
            get hidden() {
                return hidden
            },
        },
        configurable: true,
    })
    Object.defineProperty(globalThis, 'window', {
        value: { focus: () => focused++, AudioContext: FakeAudioContext },
        configurable: true,
    })
}

function uninstall() {
    for (const key of KEYS) {
        const descriptor = saved.get(key)
        if (descriptor) Object.defineProperty(globalThis, key, descriptor)
        else delete (globalThis as unknown as Record<string, unknown>)[key]
    }
    saved.clear()
}

beforeEach(() => {
    store = memoryStorage()
    focused = 0
    hidden = false
    FakeAudioContext.instances = []
    FakeAudioContext.oscillators = []
    FakeNotification.permission = 'granted'
    FakeNotification.nextPermission = 'granted'
    FakeNotification.requested = 0
    FakeNotification.instances = []
    install()
})

afterEach(() => uninstall())

describe('sound cue preferences', () => {
    test('sound cues default on and browser notifications default off', () => {
        expect(isSoundCuesEnabled()).toBe(true)
        expect(isBrowserNotificationsEnabled()).toBe(false)
    })

    test('both choices persist under their storage keys', async () => {
        setSoundCuesEnabled(false)
        expect(isSoundCuesEnabled()).toBe(false)
        expect(store.values.get('postdot.sound-cues')).toBe('false')
        setSoundCuesEnabled(true)
        expect(isSoundCuesEnabled()).toBe(true)

        expect(await setBrowserNotificationsEnabled(true)).toBe(true)
        expect(isBrowserNotificationsEnabled()).toBe(true)
        expect(store.values.get('postdot.browser-notifications')).toBe('true')

        expect(await setBrowserNotificationsEnabled(false)).toBe(false)
        expect(isBrowserNotificationsEnabled()).toBe(false)
        expect(store.values.get('postdot.browser-notifications')).toBe('false')
    })

    test('stored values are honoured on the next read', () => {
        store = memoryStorage({
            'postdot.sound-cues': 'false',
            'postdot.browser-notifications': 'true',
        })
        Object.defineProperty(globalThis, 'localStorage', { value: store, configurable: true })
        expect(isSoundCuesEnabled()).toBe(false)
        expect(isBrowserNotificationsEnabled()).toBe(true)
    })

    test('unavailable storage falls back to the defaults without throwing', () => {
        Object.defineProperty(globalThis, 'localStorage', {
            get() {
                throw new Error('blocked')
            },
            configurable: true,
        })
        expect(isSoundCuesEnabled()).toBe(true)
        expect(isBrowserNotificationsEnabled()).toBe(false)
        expect(() => setSoundCuesEnabled(false)).not.toThrow()
        expect(() => playSoundCue('notification')).not.toThrow()
    })
})

describe('playSoundCue', () => {
    test('dictation start rises and stop falls with two soft notes each', () => {
        playSoundCue('dictation-start')
        const rising = FakeAudioContext.oscillators.map(item => item.frequency.value)
        expect(rising).toHaveLength(2)
        expect(rising[1]!).toBeGreaterThan(rising[0]!)

        FakeAudioContext.oscillators = []
        playSoundCue('dictation-stop')
        const falling = FakeAudioContext.oscillators.map(item => item.frequency.value)
        expect(falling).toHaveLength(2)
        expect(falling[1]!).toBeLessThan(falling[0]!)
        // One lazily created context is reused, not one per cue.
        expect(FakeAudioContext.instances.length).toBeLessThanOrEqual(1)
    })

    test('assistant done and notification cues stay quiet when sound cues are off', () => {
        setSoundCuesEnabled(false)
        playSoundCue('assistant-done')
        playSoundCue('notification')
        expect(FakeAudioContext.instances).toHaveLength(0)

        setSoundCuesEnabled(true)
        playSoundCue('assistant-done')
        expect(FakeAudioContext.oscillators.length).toBeGreaterThan(0)
        FakeAudioContext.oscillators = []
        playSoundCue('notification')
        expect(FakeAudioContext.oscillators).toHaveLength(1)
    })

    test('missing AudioContext is a silent no-op', () => {
        delete (globalThis as unknown as Record<string, unknown>).AudioContext
        expect(() => playSoundCue('dictation-start')).not.toThrow()
        expect(FakeAudioContext.instances).toHaveLength(0)
    })
})

describe('browser notification preference', () => {
    test('enabling asks permission and only sticks when granted', async () => {
        FakeNotification.nextPermission = 'denied'
        expect(await setBrowserNotificationsEnabled(true)).toBe(false)
        expect(isBrowserNotificationsEnabled()).toBe(false)

        FakeNotification.nextPermission = 'granted'
        expect(await setBrowserNotificationsEnabled(true)).toBe(true)
        expect(isBrowserNotificationsEnabled()).toBe(true)
        expect(FakeNotification.requested).toBe(2)
    })

    test('turning off never asks for permission', async () => {
        await setBrowserNotificationsEnabled(false)
        expect(FakeNotification.requested).toBe(0)
    })

    test('missing Notification API declines without throwing', async () => {
        delete (globalThis as unknown as Record<string, unknown>).Notification
        expect(await setBrowserNotificationsEnabled(true)).toBe(false)
        expect(isBrowserNotificationsEnabled()).toBe(false)
        expect(() => sendBrowserNotification('Hello')).not.toThrow()
    })
})

describe('sendBrowserNotification', () => {
    test('fires only when enabled, granted and the tab is hidden, and click focuses', async () => {
        await setBrowserNotificationsEnabled(true)
        hidden = true
        sendBrowserNotification('Postdot Assistant', 'The reply is ready.')
        expect(FakeNotification.instances).toHaveLength(1)
        expect(FakeNotification.instances[0]).toMatchObject({
            title: 'Postdot Assistant',
            body: 'The reply is ready.',
        })
        FakeNotification.instances[0]!.onclick?.()
        expect(focused).toBe(1)
    })

    test('stays silent while the tab is visible', async () => {
        await setBrowserNotificationsEnabled(true)
        hidden = false
        sendBrowserNotification('Postdot Assistant')
        expect(FakeNotification.instances).toHaveLength(0)
    })

    test('stays silent when the preference is off or permission was revoked', async () => {
        hidden = true
        sendBrowserNotification('Postdot Assistant')
        expect(FakeNotification.instances).toHaveLength(0)

        await setBrowserNotificationsEnabled(true)
        FakeNotification.permission = 'denied'
        sendBrowserNotification('Postdot Assistant')
        expect(FakeNotification.instances).toHaveLength(0)
    })
})
