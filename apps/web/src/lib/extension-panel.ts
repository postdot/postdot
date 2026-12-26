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
export const inExtensionPanel = typeof window !== 'undefined' && window.parent !== window

let tab: PanelTab | null = null
let handover: PanelHandover | null = null
const listeners = new Set<() => void>()
const changed = () => listeners.forEach(listener => listener())

let answer: (message: StudioMessage) => void = () => {}

/** Starts listening, once, before Studio is drawn. */
export async function followExtensionPanel(): Promise<void> {
    if (!inExtensionPanel) return
    const origin = await fetch('/api/extension/studio-frame')
        .then(response => response.json() as Promise<{ origin: string | null }>)
        .then(body => body.origin)
        .catch(() => null)
    if (origin === null) return
    answer = message => window.parent.postMessage(message, origin)
    window.addEventListener('message', event => {
        if (event.source !== window.parent || event.origin !== origin) return
        const message = readPanelMessage(event.data)
        if (message?.type === 'postdot:tab') tab = message.tab
        else if (message?.type === 'postdot:handover') handover = message.handover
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
