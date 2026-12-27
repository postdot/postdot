import {
    readPanelMessage,
    type PanelHandover,
    type PanelTab,
    type StudioMessage,
} from '@postdot/core/extension-panel'
import { useSyncExternalStore } from 'react'

/**
 * Studio in the panel of the browser extension (SPEC-031). The server lets one extension hold this
 * page, the one the person connected, so being held at all means being in it. What the extension
 * says is read only when it comes from that very address.
 */
export const isInExtensionPanel = () => window.parent !== window

let tab: PanelTab | null = null
let handover: PanelHandover | null = null
let stops = 0
const listeners = new Set<() => void>()
const changed = () => listeners.forEach(listener => listener())

let answer: (message: StudioMessage) => void = () => {}

const holder = () =>
    fetch('/api/extension/studio-frame')
        .then(response => response.json() as Promise<{ origin: string | null }>)
        .then(body => body.origin)
        .catch(() => null)

let heldFor: string | undefined

/**
 * Whether this panel belongs to the person signed in. Somebody else may sign in inside it, and the
 * page is not loaded again then: the server is asked once for each person.
 */
export async function panelIsFor(userId: string): Promise<boolean> {
    if (!isInExtensionPanel() || heldFor === userId) return true
    if ((await holder()) === null) return false
    heldFor = userId
    return true
}

/** Starts listening, once, before Studio is drawn. */
export async function followExtensionPanel(): Promise<void> {
    if (!isInExtensionPanel()) return
    const origin = await holder()
    if (origin === null) return
    answer = message => window.parent.postMessage(message, origin)
    window.addEventListener('message', event => {
        if (event.source !== window.parent || event.origin !== origin) return
        const message = readPanelMessage(event.data)
        if (message?.type === 'postdot:tab') tab = message.tab
        else if (message?.type === 'postdot:handover') handover = message.handover
        else if (message?.type === 'postdot:stop') stops += 1
        else return
        changed()
    })
    answer({ type: 'postdot:ready' })
}

const subscribe = (listener: () => void) => {
    listeners.add(listener)
    return () => void listeners.delete(listener)
}

/** The page where the Assistant may work now. */
export const usePanelTab = () => useSyncExternalStore(subscribe, () => tab)

/** What the person just handed over, until `takeHandover`. */
export const usePanelHandover = () => useSyncExternalStore(subscribe, () => handover)

/** Grows each time the person presses Stop in the bar of the extension. */
export const usePanelStops = () => useSyncExternalStore(subscribe, () => stops)

export function takeHandover({ id }: PanelHandover): void {
    if (handover?.id !== id) return
    handover = null
    answer({ type: 'postdot:taken', id })
    changed()
}

/** A name the media library can show. */
export function pictureName(type: string): string {
    const extension = /^image\/(\w+)/.exec(type)?.[1]?.replace('jpeg', 'jpg') ?? 'png'
    return `picture.${extension}`
}

/**
 * What a page wrote, as a quotation: the person and the Assistant see whose words they are, and the
 * server never takes them for a request of the person.
 */
export function quotedFromPage(text: string): string {
    return text
        .split('\n')
        .map(line => (line === '' || /^https?:\/\/\S+$/.test(line) ? line : `> ${line}`))
        .join('\n')
}
