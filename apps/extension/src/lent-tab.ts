import {
    refusesScripts,
    type LentTabAnswer,
    type LentTabOrder,
    type LentTabRefusal,
} from '@postdot/core/assistant-browser'

import { webAddress } from './capture'
import {
    callAsPerson,
    ConnectionError,
    lentTabKey,
    permissionFor,
    savedConnection,
    sitesKey,
    type Connection,
} from './connection'
import type { PageOrder, PageOutcome } from './page/act'
import { say } from './words'

/**
 * The tab lent to the Assistant (SPEC-031, step 3). The worker asks the server for the next order,
 * has it carried out in that tab, and answers with the following request.
 *
 * The loan is kept in the memory of the browser. Taking it away from there is what ends it, from the
 * panel as from here.
 */
export interface LentTab {
    /** The name the server gave to this loan. */
    readonly id: string
    readonly tabId: number
    readonly origin: string
    readonly title: string
}

/** The page on which the person last pressed the icon or the menu: the one they may lend. */
export interface PressedTab {
    /** Names the press, which is acted upon once. */
    readonly id: string
    readonly tabId: number
    readonly address: string
    readonly title: string
    /** Not acted upon yet. A tab taken back is not lent again by itself. */
    readonly fresh: boolean
}

export type LendingProblem = 'work_refused' | 'work_left' | 'work_off' | 'work_right' | 'offline'

export class LendingError extends Error {
    constructor(readonly problem: LendingProblem) {
        super(problem)
    }
}

export const pressedTabKey = (windowId: number) => `pressed:${windowId}`

const largestFile = 10 * 1024 * 1024

/**
 * Whether this panel is the one to act on a press. A window may show several, and lending the tab
 * twice would leave the first loan, already ended on the server, in place of the second.
 */
export async function claimPress(windowId: number, id: string): Promise<boolean> {
    const key = pressedTabKey(windowId)
    return navigator.locks.request('postdot-press', async () => {
        const pressed = (await chrome.storage.session.get<Record<string, PressedTab>>(key))[key]
        if (pressed?.id !== id || !pressed.fresh) return false
        await chrome.storage.session.set({ [key]: { ...pressed, fresh: false } })
        return true
    })
}

export async function savedLentTab(): Promise<LentTab | null> {
    return (
        (await chrome.storage.session.get<Record<string, LentTab>>(lentTabKey))[lentTabKey] ?? null
    )
}

/** Why a page cannot be lent, whatever its owner wants. */
export function cannotLend(
    address: string,
    connection: Pick<Connection, 'origin' | 'studio'>
): boolean {
    const known = webAddress(address)
    if (known === '' || refusesScripts(known)) return true
    // In the person's own Postdot, the Assistant could allow itself what it asks.
    const { hostname } = new URL(known)
    return [connection.origin, connection.studio].some(own => new URL(own).hostname === hostname)
}

const allowedSites = async () =>
    (await chrome.storage.local.get<Record<string, string[]>>(sitesKey))[sitesKey] ?? []

/** Whether the person let the Assistant work on this site before. */
export async function isAllowedSite(address: string): Promise<boolean> {
    const known = webAddress(address)
    return known !== '' && (await allowedSites()).includes(new URL(known).origin)
}

/**
 * Lets the Assistant work on a site from now on. To call in the press itself. Firefox ends the
 * access of a press at the next page, so there the browser asks for the site, once. Whoever says no
 * keeps the page they are on.
 */
export async function allowSite(address: string): Promise<void> {
    const { origin } = new URL(address)
    if ('sidebarAction' in chrome)
        await chrome.permissions.request(permissionFor(origin)).catch(() => false)
    const sites = await allowedSites()
    if (!sites.includes(origin)) await chrome.storage.local.set({ [sitesKey]: [...sites, origin] })
}

const send = (body: object, signal?: AbortSignal): RequestInit => ({
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    ...(signal === undefined ? {} : { signal }),
})

/** Runs in the page, with the code already there or put there now. */
async function inPage<Args extends unknown[], Result>(
    tabId: number,
    func: (...args: Args) => Result,
    args: Args
): Promise<Awaited<Result> | undefined> {
    const target = { tabId }
    const [ready] = await chrome.scripting.executeScript({
        target,
        func: () => globalThis.postdotTab !== undefined,
    })
    if (ready?.result !== true) await chrome.scripting.executeScript({ target, files: ['page.js'] })
    const [done] = await chrome.scripting.executeScript({ target, func, args })
    return done?.result as Awaited<Result> | undefined
}

async function mark(tab: LentTab, lent: boolean) {
    const { tabId } = tab
    await chrome.action.setBadgeText({ tabId, text: lent ? 'ON' : '' }).catch(() => undefined)
    if (lent)
        await chrome.action
            .setBadgeBackgroundColor({ tabId, color: '#16a34a' })
            .catch(() => undefined)
    await (
        lent
            ? inPage(tabId, words => globalThis.postdotFrame?.show(words), [say('lent_frame')])
            : inPage(tabId, () => globalThis.postdotFrame?.hide(), [])
    ).catch(() => undefined)
}

/** Lends the tab the person pressed the icon on. */
export async function lendTab(
    pressed: Pick<PressedTab, 'tabId' | 'address' | 'title'>
): Promise<void> {
    const connection = await savedConnection()
    if (connection === null) throw new ConnectionError('session_ended')
    if (cannotLend(pressed.address, connection)) throw new LendingError('work_refused')
    const { origin } = new URL(pressed.address)
    // The browser ended its access if the tab went to another site since the press.
    const [seen] = await chrome.scripting
        .executeScript({
            target: { tabId: pressed.tabId },
            func: () => ({
                origin: location.origin,
                name: document.querySelector<HTMLMetaElement>('meta[name="application-name"]')
                    ?.content,
            }),
        })
        .catch(() => [])
    if (seen?.result?.origin !== origin) throw new LendingError('work_left')
    // The same Studio under another address than the one this browser is connected to.
    if (seen.result.name === 'Postdot Studio') throw new LendingError('work_refused')
    const response = await callAsPerson(
        '/api/assistant/lent-tab',
        send({ url: pressed.address, title: pressed.title.slice(0, 300) })
    )
    const answer = (await response.json().catch(() => ({}))) as {
        id?: string
        error?: { code?: string }
    }
    if (!response.ok || answer.id === undefined) {
        const code = answer.error?.code
        throw new LendingError(
            code === 'labs_feature_disabled'
                ? 'work_off'
                : code === 'insufficient_api_key_permissions'
                  ? 'work_right'
                  : code === 'site_refused'
                    ? 'work_refused'
                    : 'offline'
        )
    }
    const { tabId, title } = pressed
    await chrome.storage.session.set({
        [lentTabKey]: { id: answer.id, tabId, origin, title } satisfies LentTab,
    })
}

/** Ends the loan here at once. The worker sees it and tells the server. */
export async function takeBack(id?: string): Promise<void> {
    if (id !== undefined && (await savedLentTab())?.id !== id) return
    await chrome.storage.session.remove(lentTabKey)
}

const settled = (tab: chrome.tabs.Tab) => tab.status === 'complete'

function pause(ms: number, signal?: AbortSignal): Promise<void> {
    if (signal?.aborted) return Promise.resolve()
    return new Promise(resolve => {
        const done = () => {
            clearTimeout(timer)
            signal?.removeEventListener('abort', done)
            resolve()
        }
        const timer = setTimeout(done, ms)
        signal?.addEventListener('abort', done, { once: true })
    })
}

function untilAborted(signal: AbortSignal): Promise<never> {
    return new Promise((_resolve, reject) => {
        if (signal.aborted) {
            reject(new DOMException('Aborted', 'AbortError'))
            return
        }
        signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), {
            once: true,
        })
    })
}

/** Waits for the page an action may have opened. */
async function pageSettles(tabId: number, signal?: AbortSignal) {
    const until = Date.now() + 10_000
    await pause(400, signal)
    while (!signal?.aborted && Date.now() < until && !settled(await chrome.tabs.get(tabId)))
        await pause(200, signal)
}

async function toBase64(bytes: Blob): Promise<string> {
    const content = new Uint8Array(await bytes.arrayBuffer())
    let text = ''
    for (let at = 0; at < content.length; at += 32_768)
        text += String.fromCharCode(...content.subarray(at, at + 32_768))
    return btoa(text)
}

/** What the lent tab shows, only while it is in front: the browser takes pictures of windows. */
async function picture(tab: LentTab): Promise<string | null> {
    const inFront = async () => {
        const { active, windowId } = await chrome.tabs.get(tab.tabId)
        return active ? windowId : null
    }
    const windowId = await inFront()
    if (windowId === null) return null
    const size = await inPage(tab.tabId, () => [innerWidth, innerHeight] as const, [])
    // Firefox only allows it on the page where the icon was pressed.
    const taken = await chrome.tabs
        .captureVisibleTab(windowId, { format: 'jpeg', quality: 80 })
        .catch(() => null)
    if (taken === null || (await inFront()) !== windowId || size === undefined) return null
    const bitmap = await createImageBitmap(await (await fetch(taken)).blob())
    // One pixel for one pixel of the page, so a place in the picture is a place in the page.
    const canvas = new OffscreenCanvas(size[0], size[1])
    canvas.getContext('2d')!.drawImage(bitmap, 0, 0, size[0], size[1])
    bitmap.close()
    return toBase64(await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.65 }))
}

interface Report {
    readonly orderId: string
    readonly answer?: LentTabAnswer
    readonly refusal?: LentTabRefusal
}

async function fileOf(
    { media }: LentTabOrder,
    signal?: AbortSignal
): Promise<PageOrder['file'] | null> {
    if (media === undefined) return undefined
    const { projectId, assetId, fileName } = media
    const response = await callAsPerson(
        `/api/projects/${encodeURIComponent(projectId)}/media/${encodeURIComponent(assetId)}/content`,
        signal === undefined ? {} : { signal }
    )
    if (!response.ok || Number(response.headers.get('content-length')) > largestFile) return null
    const content = await response.blob()
    if (content.size > largestFile) return null
    const type = content.type.split(';')[0]!
    return { name: fileName, type, base64: await toBase64(content) }
}

async function carryOut(
    tab: LentTab,
    received: LentTabOrder,
    signal: AbortSignal
): Promise<Omit<Report, 'orderId'>> {
    const { media: _media, ...order } = received
    const file = await fileOf(received, signal)
    if (file === null) return { refusal: 'failed' }
    // The last look before acting: "Stop" may have been pressed meanwhile.
    if (signal.aborted || (await savedLentTab())?.id !== tab.id) return { refusal: 'failed' }
    const act = (what: PageOrder) =>
        inPage(tab.tabId, given => globalThis.postdotTab!(given), [what]) as Promise<
            PageOutcome | undefined
        >
    const outcome = await act({
        ...order,
        origin: tab.origin,
        ...(file === undefined ? {} : { file }),
    })
    if (signal.aborted || outcome === undefined) return { refusal: 'failed' }
    if ('refusal' in outcome) return outcome
    if (order.action === 'screenshot') {
        const image = await picture(tab)
        return signal.aborted || image === null || 'open' in outcome
            ? { refusal: 'not_in_front' }
            : { answer: { ...outcome.answer, image } }
    }
    if ('open' in outcome) {
        if (signal.aborted || (await savedLentTab())?.id !== tab.id) return { refusal: 'failed' }
        await chrome.tabs.update(tab.tabId, { url: outcome.open })
    } else if (['read', 'probe', 'wait'].includes(order.action)) return outcome
    await pageSettles(tab.tabId, signal)
    if (signal.aborted || (await savedLentTab())?.id !== tab.id) return { refusal: 'failed' }
    // Where that led. It fails if the tab left the site, and the loan is over then.
    const after = await act({ id: order.id, action: 'screenshot', origin: tab.origin })
    return after === undefined || 'open' in after ? { refusal: 'failed' } : after
}

let serving: string | null = null

/** Asks for orders until the loan ends, on one side or the other. */
async function serve(tab: LentTab) {
    if (serving === tab.id) return
    serving = tab.id
    const over = new AbortController()
    const watch = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
        const change = area === 'session' ? changes[lentTabKey] : undefined
        if (change !== undefined && (change.newValue as LentTab | undefined)?.id !== tab.id)
            over.abort()
    }
    chrome.storage.onChanged.addListener(watch)
    await mark(tab, true)
    let report: Report | undefined
    let away = 0
    try {
        while (!over.signal.aborted) {
            // Also what tells the browser that this worker is still at work.
            if ((await savedLentTab())?.id !== tab.id) break
            let response: Response
            try {
                response = await callAsPerson(
                    `/api/assistant/lent-tab/${tab.id}/next`,
                    send(report === undefined ? {} : { report }, over.signal)
                )
                if (response.status >= 502 && response.status <= 504)
                    throw new ConnectionError('offline')
            } catch (error) {
                if (over.signal.aborted) break
                if (error instanceof ConnectionError && error.problem === 'session_ended') break
                // The server restarts, or the network is away for a moment.
                away += 1
                if (away > 20) break
                await pause(Math.min(away, 5) * 1_000, over.signal)
                continue
            }
            if (!response.ok) break
            away = 0
            report = undefined
            const { order } = (await response.json()) as { order: LentTabOrder | null }
            if (order === null || over.signal.aborted) continue
            try {
                const outcome = await Promise.race([
                    carryOut(tab, order, over.signal),
                    untilAborted(over.signal),
                ])
                report = { orderId: order.id, ...outcome }
            } catch {
                if (over.signal.aborted) break
                report = { orderId: order.id, refusal: 'failed' }
                // No access any more: the tab is closed, or on another site.
                if (!(await stillThere(tab))) break
            }
        }
    } finally {
        chrome.storage.onChanged.removeListener(watch)
        await takeBack(tab.id)
        // The same tab may be lent again already: its frame is then that of the new loan.
        if ((await savedLentTab())?.tabId !== tab.tabId) await mark(tab, false)
        if (serving === tab.id) serving = null
        await callAsPerson(`/api/assistant/lent-tab?id=${tab.id}`, { method: 'DELETE' }).catch(
            () => undefined
        )
    }
}

async function stillThere(tab: LentTab): Promise<boolean> {
    const [seen] = await chrome.scripting
        .executeScript({ target: { tabId: tab.tabId }, func: () => location.origin })
        .catch(() => [])
    return seen?.result === tab.origin
}

/** Follows the loan for as long as the browser is open. */
export function followLentTab() {
    const resume = () => void savedLentTab().then(tab => (tab === null ? undefined : serve(tab)))
    chrome.storage.onChanged.addListener((changes, area) => {
        if (area === 'session' && changes[lentTabKey]?.newValue !== undefined) resume()
    })
    chrome.tabs.onRemoved.addListener(tabId => {
        void savedLentTab().then(tab => (tab?.tabId === tabId ? takeBack(tab.id) : undefined))
    })
    chrome.tabs.onUpdated.addListener((tabId, { status }) => {
        if (status !== 'complete') return
        void savedLentTab().then(async tab => {
            if (tab?.tabId !== tabId) return
            // A new page of the same site needs its frame again. Another site ends the loan.
            if (await stillThere(tab)) await mark(tab, true)
            else await takeBack(tab.id)
        })
    })
    // This worker may be stopped and started again in the middle of a loan.
    resume()
}
