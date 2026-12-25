import { afterPageLoad } from '@postdot/browser-errors/recovery'

/** Only Chromium browsers let a page offer its own installation. */
interface InstallPromptEvent extends Event {
    prompt(): Promise<unknown>
}

let offer: InstallPromptEvent | null = null
const listeners = new Set<() => void>()

function setOffer(next: InstallPromptEvent | null) {
    offer = next
    for (const listener of listeners) listener()
}

export function subscribeInstallOffer(listener: () => void): () => void {
    listeners.add(listener)
    return () => listeners.delete(listener)
}

export const installOffered = (): boolean => offer !== null

/** Opens the browser's own question. It can be asked once: the browser sends a new offer later. */
export async function installApp(): Promise<void> {
    const current = offer
    setOffer(null)
    await current?.prompt()
}

/** Shares can only arrive in an installed Studio, so no one else gets the worker. */
function receiveShares() {
    // Absent over plain HTTP. The file is not named `/share…`: proxies send that path to the API.
    if (!('serviceWorker' in navigator)) return
    navigator.serviceWorker
        .register('/incoming-share-worker.js', { scope: '/dashboard/share' })
        .catch(() => undefined)
}

/** Runs before the first page: the browser makes its offer once, and does not wait. */
export function watchInstallation() {
    window.addEventListener('beforeinstallprompt', event => {
        // The offer lives in the personal settings, not in a banner over the work.
        event.preventDefault()
        setOffer(event as InstallPromptEvent)
    })
    window.addEventListener('appinstalled', () => {
        setOffer(null)
        receiveShares()
    })
    if (window.matchMedia('(display-mode: standalone)').matches) afterPageLoad(receiveShares)
}
