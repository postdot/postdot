/**
 * Gestures made by the browser itself (SPEC-031), in Chromium: a page cannot tell them from those of
 * a mouse and a keyboard, so it does not ignore them. The browser says all along, in a bar of its
 * own, that Postdot does this. Firefox has nothing of the kind: there the page's script does them.
 */
export type Gesture =
    | { readonly kind: 'click'; readonly x: number; readonly y: number }
    | {
          readonly kind: 'key'
          readonly key: string
          readonly code: string
          readonly keyCode: number
          readonly text: string
          readonly modifiers: number
      }

export const canGesture = () => chrome.debugger !== undefined

const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

let held: number | null = null

/** Takes hold of a tab. False when the browser refuses, as when its own tools are open on it. */
export async function holdTab(tabId: number): Promise<boolean> {
    if (!canGesture()) return false
    if (held === tabId) return true
    await releaseTab()
    try {
        await chrome.debugger.attach({ tabId }, '1.3')
        held = tabId
        return true
    } catch {
        return false
    }
}

export async function releaseTab(): Promise<void> {
    if (held === null) return
    const tabId = held
    held = null
    await chrome.debugger.detach({ tabId }).catch(() => undefined)
}

/** The person closed the bar of the browser: that is a way to say stop. */
export function onTakenBack(stop: () => void): void {
    chrome.debugger?.onDetach.addListener(({ tabId }, reason) => {
        if (tabId !== held) return
        held = null
        if (reason === 'canceled_by_user') stop()
    })
}

export async function makeGesture(tabId: number, gesture: Gesture): Promise<void> {
    const send = (method: string, params: object) =>
        chrome.debugger.sendCommand({ tabId }, method, params as Record<string, unknown>)
    if (gesture.kind === 'click') {
        const zoom = await chrome.tabs.getZoom(tabId)
        const place = { x: gesture.x * zoom, y: gesture.y * zoom }
        const button = { ...place, button: 'left', clickCount: 1 }
        await send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...place })
        // The time a hand takes: pages react to the pointer before the press.
        await pause(60)
        await send('Input.dispatchMouseEvent', { type: 'mousePressed', buttons: 1, ...button })
        await pause(40)
        await send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...button })
        return
    }
    const { key, code, keyCode, text, modifiers } = gesture
    const common = { key, code, modifiers, windowsVirtualKeyCode: keyCode }
    await send('Input.dispatchKeyEvent', {
        type: text === '' ? 'rawKeyDown' : 'keyDown',
        ...common,
        ...(text === '' ? {} : { text }),
    })
    await pause(30)
    await send('Input.dispatchKeyEvent', { type: 'keyUp', ...common })
}
