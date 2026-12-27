import {
    isSameAddress,
    type LentTabAnswer,
    type LentTabOrder,
    type LentTabRefusal,
} from '@postdot/core/assistant-browser'

import {
    callAsPerson,
    connectionKey,
    ConnectionError,
    elsewhereKey,
    lentTabKey,
    pausedKey,
    savedConnection,
    type Connection,
} from './connection'
import { holdTab, makeGesture, onTakenBack, releaseTab, type Begin } from './gestures'
import type { PageOrder, PageOutcome } from './page/act'
import { forgetPictures } from './pictures'
import { closedPage, savedSettings, type Closed } from './settings'
import { say } from './words'

/**
 * The browser of the person, open to their Assistant for as long as a panel is (SPEC-031). The worker
 * follows the page in front, asks the server for the next order, has it carried out, and answers with
 * the following request. While the Assistant works it keeps to its own tab, whatever the person looks
 * at.
 *
 * It is kept in the memory of the browser. Taking it away from there is what stops everything, from
 * the panel as from here.
 */
export interface LentTab {
    /** The name the server gave to this loan. */
    readonly id: string
    readonly windowId: number
    /** The tab in use; null when none can be. */
    readonly tabId: number | null
    /** The site of its page; null when the Assistant does not work there. */
    readonly origin: string | null
    readonly address: string | null
    readonly title: string
    /** The tabs of this piece of work. The Assistant names them by their number in the browser. */
    readonly tabs: readonly number[]
    readonly working: boolean
}

/** What a window shows, for its panel. */
export interface FrontPage {
    readonly host: string
    readonly address: string
    readonly closed: Closed | null
}

export type LendingProblem = 'work_off' | 'work_right' | 'offline'

export const frontKey = (windowId: number) => `front:${windowId}`
export const problemKey = 'problem'
/** A panel says it is open by holding this line to the worker, named after its window. */
export const panelLine = 'panel:'

const largestFile = 10 * 1024 * 1024
const mostTabs = 20

async function kept<Value>(key: string): Promise<Value | null> {
    return (await chrome.storage.session.get<Record<string, Value>>(key))[key] ?? null
}
export const savedLentTab = () => kept<LentTab>(lentTabKey)

/** Every change of the loan, "Stop" and the start of every effect go one after the other. */
const inTurn = <Result>(work: () => Promise<Result>): Promise<Result> =>
    navigator.locks.request('postdot-loan', work) as Promise<Result>

class Stopped extends Error {}

/**
 * Starts effects for one loan only while it lives: once "Stop" went through, nothing begins any more,
 * whatever was waiting for an answer of the browser. The turn is held to start it, not to finish it.
 */
function beginner(id: string, signal: AbortSignal): Begin {
    return async effect => {
        const { started } = await inTurn(async () => {
            if (signal.aborted || (await savedLentTab())?.id !== id) throw new Stopped()
            return { started: effect() }
        })
        return started
    }
}

/** Changes the loan, unless it ended or was replaced meanwhile. */
async function change(id: string, next: Partial<LentTab>): Promise<LentTab | null> {
    return inTurn(async () => {
        const now = await savedLentTab()
        if (now?.id !== id) return null
        const changed = { ...now, ...next }
        await chrome.storage.session.set({ [lentTabKey]: changed })
        return changed
    })
}

const send = (body: object, signal?: AbortSignal): RequestInit => ({
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    ...(signal === undefined ? {} : { signal }),
})

const atOnce: Begin = effect => effect()

/** Runs in the page, with the code already there or put there now. */
async function inPage<Args extends unknown[], Result>(
    tabId: number,
    func: (...args: Args) => Result,
    args: Args,
    begin: Begin = atOnce
): Promise<Awaited<Result> | undefined> {
    const target = { tabId }
    const [ready] = await begin(() =>
        chrome.scripting.executeScript({
            target,
            func: () => globalThis.postdotTab !== undefined,
        })
    )
    if (ready?.result !== true)
        await begin(() => chrome.scripting.executeScript({ target, files: ['page.js'] }))
    const [done] = await begin(() => chrome.scripting.executeScript({ target, func, args }))
    return done?.result as Awaited<Result> | undefined
}

/** Shows in the page itself where the Assistant is at work. */
async function mark(tabId: number | null, working: boolean, begin: Begin = atOnce) {
    if (tabId === null) return
    await begin(() =>
        chrome.action.setBadgeText({ tabId, text: working ? '•' : '' }).catch(() => undefined)
    )
    if (working)
        await chrome.action
            .setBadgeBackgroundColor({ tabId, color: '#16a34a' })
            .catch(() => undefined)
    await (
        working
            ? inPage(
                  tabId,
                  words => globalThis.postdotFrame?.show(words),
                  [say('lent_frame')],
                  begin
              )
            : inPage(tabId, () => globalThis.postdotFrame?.hide(), [])
    ).catch(() => undefined)
}

/** Ends the loan here at once. The worker sees it and tells the server. */
export async function takeBack(id?: string): Promise<void> {
    await inTurn(async () => {
        if (id !== undefined && (await savedLentTab())?.id !== id) return
        await chrome.storage.session.remove(lentTabKey)
    })
}

/** Stops everything, until the person presses Resume. */
export async function stopWorking(): Promise<void> {
    await inTurn(async () => {
        await chrome.storage.session.set({ [pausedKey]: true })
        await chrome.storage.session.remove(lentTabKey)
    })
}

/** What a panel says on its line, when the person does something there. */
export type PanelWord = 'opened' | 'used' | 'here'

export const resumeWorking = () => chrome.storage.session.remove(pausedKey)

/** Why the server ended a loan. Another browser took over: this one stops asking. */
async function heardEnd(response: Response): Promise<void> {
    const answer = (await response.json().catch(() => ({}))) as { error?: { code?: string } }
    if (answer.error?.code === 'lent_tab_elsewhere')
        await chrome.storage.session.set({ [elsewhereKey]: true })
}

/** The person wants the Assistant in this browser: until then, it does not take it from another. */
let claimed = false
/** How many times in a row the server ended a loan, and when to try again. */
let endings = 0
let notBefore = 0
const longestWaitMs = 60_000
const waitAfter = (times: number) => Math.min(500 * 2 ** Math.min(times, 10), longestWaitMs)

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
    const settled = async () => (await chrome.tabs.get(tabId)).status === 'complete'
    while (!signal?.aborted && Date.now() < until && !(await settled())) await pause(200, signal)
}

async function toBase64(bytes: Blob): Promise<string> {
    const content = new Uint8Array(await bytes.arrayBuffer())
    let text = ''
    for (let at = 0; at < content.length; at += 32_768)
        text += String.fromCharCode(...content.subarray(at, at + 32_768))
    return btoa(text)
}

/** What the tab shows, only while it is in front: the browser takes pictures of windows. */
async function picture(tabId: number, begin: Begin): Promise<string | null> {
    const inFront = async () => {
        const { active, windowId } = await chrome.tabs.get(tabId)
        return active ? windowId : null
    }
    const windowId = await inFront()
    if (windowId === null) return null
    const size = await inPage(tabId, () => [innerWidth, innerHeight] as const, [], begin)
    const taken = await begin(() =>
        chrome.tabs.captureVisibleTab(windowId, { format: 'jpeg', quality: 80 }).catch(() => null)
    )
    if (taken === null || (await inFront()) !== windowId || size === undefined) return null
    const bitmap = await createImageBitmap(await (await fetch(taken)).blob())
    // One pixel for one pixel of the page, so a place in the picture is a place in the page.
    const canvas = new OffscreenCanvas(size[0], size[1])
    canvas.getContext('2d')!.drawImage(bitmap, 0, 0, size[0], size[1])
    bitmap.close()
    return toBase64(await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.65 }))
}

type Outcome = { readonly answer: LentTabAnswer } | { readonly refusal: LentTabRefusal }
type Report = { readonly orderId: string } & Outcome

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

const refusalOf = (closed: Closed): LentTabRefusal =>
    closed === 'nothing' ? 'no_page' : 'site_off'

const alreadyOpen =
    'This page was already open. It was not loaded again, and what is written in it is still there.'

/** Whether the browser lets anything run in the page, once it is there. A PDF is not a page. */
async function isReadable(tabId: number): Promise<boolean> {
    await pageSettles(tabId)
    return chrome.scripting.executeScript({ target: { tabId }, func: () => true }).then(
        () => true,
        () => false
    )
}

/** One order, from the last check to what the page shows afterwards. */
async function carryOut(
    id: string,
    connection: Connection,
    received: LentTabOrder,
    signal: AbortSignal
): Promise<Outcome> {
    const { media: _media, ...order } = received
    const file = await fileOf(received, signal)
    if (file === null) return { refusal: 'failed' }
    const loan = await savedLentTab()
    // The last look before acting: "Stop" may have been pressed meanwhile.
    if (signal.aborted || loan?.id !== id) return { refusal: 'failed' }
    const { autonomy } = await savedSettings()
    const begin = beginner(id, signal)
    const { page } = order

    /** What a page answers, seen only where the Assistant may work. */
    async function ask(
        tabId: number,
        what: Omit<PageOrder, 'origin' | 'autonomy'>
    ): Promise<PageOutcome> {
        const { url } = await chrome.tabs.get(tabId)
        const closed = await closedPage(url, connection)
        if (closed !== null) return { refusal: refusalOf(closed) }
        const bound = what.page
        if (bound !== undefined && (bound.tab !== tabId || !isSameAddress(bound.url, url!)))
            return { refusal: 'moved' } as const
        // As late as possible: the person may have changed it since the order came.
        const { autonomy: level } = await savedSettings()
        const given = { ...what, origin: new URL(url!).origin, autonomy: level }
        const outcome = await inPage(
            tabId,
            (asked: PageOrder) => globalThis.postdotTab!(asked) as Promise<PageOutcome>,
            [given],
            begin
        ).catch(async (error: unknown): Promise<PageOutcome> => {
            if (error instanceof Stopped || (await isReadable(tabId))) throw error
            return { refusal: /\.pdf$/i.test(new URL(url!).pathname) ? 'pdf' : 'unreadable' }
        })
        if (outcome === undefined) return { refusal: 'failed' } as const
        if (!('answer' in outcome) || outcome.answer.page === undefined) return outcome
        const { document } = outcome.answer.page
        return {
            ...outcome,
            answer: { ...outcome.answer, page: { tab: tabId, document } },
        }
    }

    /** Where things stand after an action. */
    async function after(tabId: number, acted = true): Promise<Outcome> {
        await pageSettles(tabId, signal)
        const now = await savedLentTab()
        if (signal.aborted || now?.id !== id) return { refusal: 'failed' }
        // A page may have opened another tab meanwhile, which is then the one in use.
        const current = now.tabId ?? tabId
        if (current !== tabId) await pageSettles(current, signal)
        const { url, title } = await chrome.tabs.get(current)
        await change(id, { address: url ?? null, origin: new URL(url!).origin, title: title ?? '' })
        await mark(current, true, begin)
        const seen = await ask(current, { id: order.id, action: 'screenshot', after: acted })
        if ('refusal' in seen) return seen
        if (!('answer' in seen)) return { refusal: 'failed' }
        return { answer: { ...seen.answer, ...(await named(now)) } }
    }

    async function named({ tabs }: LentTab) {
        if (tabs.length < 2) return {}
        const current = (await savedLentTab())?.tabId
        const list = []
        for (const tabId of tabs) {
            const tab = await chrome.tabs.get(tabId).catch(() => null)
            if (tab !== null)
                list.push({
                    tab: tabId,
                    url: (tab.url ?? '').slice(0, 4_096),
                    title: (tab.title ?? '').slice(0, 300),
                    current: tabId === current,
                })
        }
        return { tabs: list }
    }

    /** Another site gets a tab of its own: the page of the person is not taken from them. */
    async function open(address: string): Promise<Outcome> {
        const closed = await closedPage(address, connection)
        if (closed !== null) return { refusal: refusalOf(closed) }
        const { origin } = new URL(address)
        const here = loan!.tabId
        if (here !== null && loan!.origin === origin) {
            const { url } = await chrome.tabs.get(here)
            const wanted = new URL(address).href
            const same = url !== undefined && isSameAddress(url, wanted)
            const seen = await ask(here, { id: order.id, action: 'screenshot', leaving: !same })
            if ('refusal' in seen) return seen
            // Loading it again would lose what is written in it, and show nothing more.
            if (url === wanted && 'answer' in seen)
                return { answer: { ...seen.answer, seen: alreadyOpen } }
            await begin(() => chrome.tabs.update(here, { url: address }))
            return after(here)
        }
        const tab = await begin(() =>
            chrome.tabs.create({ url: address, windowId: loan!.windowId })
        )
        await mark(here, false)
        const tabs = [...new Set([...loan!.tabs, tab.id!])].slice(-mostTabs)
        await change(id, { tabId: tab.id!, origin, address, tabs })
        return after(tab.id!)
    }

    /** Whether the page this was decided for is still there. */
    async function stillThere(tab: number | null): Promise<LentTabRefusal | null> {
        if (page === undefined) return null
        if (tab === null) return 'moved'
        const seen = await ask(tab, { id: order.id, action: 'screenshot', page })
        return 'refusal' in seen ? seen.refusal : null
    }

    const { tabId } = loan
    if (order.action === 'open' || order.action === 'switch') {
        const refusal = await stillThere(tabId)
        if (refusal !== null) return { refusal }
    }
    if (order.action === 'open') return open(order.url ?? '')
    if (order.action === 'switch') {
        const wanted = order.tab
        if (wanted === undefined || !loan.tabs.includes(wanted)) return { refusal: 'not_found' }
        await begin(() => chrome.tabs.update(wanted, { active: true }))
        await mark(tabId, false)
        await change(id, { tabId: wanted })
        return after(wanted, false)
    }
    if (order.action === 'probe' && order.of === 'open') {
        const seen = tabId === null ? null : await ask(tabId, order)
        if (seen !== null && 'answer' in seen) return seen
        const page = { url: loan.address ?? 'about:blank', title: loan.title }
        return { answer: { ...page, linked: false, wouldSubmit: autonomy === 'each' } }
    }
    if (tabId === null) return { refusal: 'no_page' }
    const presses = ['click', 'submit', 'press'].includes(order.action)
    const native = presses && (await holdTab(tabId, begin))
    const outcome = await ask(tabId, { ...order, native, ...(file === undefined ? {} : { file }) })
    if (signal.aborted) return { refusal: 'failed' }
    if ('refusal' in outcome) return outcome
    if ('open' in outcome) return open(outcome.open)
    if ('gesture' in outcome) {
        const refusal = await stillThere(tabId)
        if (refusal !== null) return { refusal }
        await makeGesture(tabId, outcome.gesture, begin)
    }
    if (order.action === 'screenshot') {
        const image = await picture(tabId, begin)
        return signal.aborted || image === null
            ? { refusal: 'not_in_front' }
            : { answer: { ...outcome.answer, image } }
    }
    if (['read', 'probe', 'wait'].includes(order.action))
        return { answer: { ...outcome.answer, ...(await named(loan)) } }
    return after(tabId)
}

let serving: { readonly id: string; readonly over: Promise<void> } | null = null

function serve(id: string, connection: Connection) {
    if (serving?.id !== id) serving = { id, over: takeOrders(id, connection) }
}

/** Asks for orders until the loan ends, on one side or the other. */
async function takeOrders(id: string, connection: Connection) {
    const over = new AbortController()
    const watch = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
        const changed = area === 'session' ? changes[lentTabKey] : undefined
        if (changed !== undefined && (changed.newValue as LentTab | undefined)?.id !== id)
            over.abort()
    }
    chrome.storage.onChanged.addListener(watch)
    let report: Report | undefined
    let away = 0
    // A worker before this one may have been stopped by the browser in the middle of the work.
    const before = await savedLentTab()
    let marked = before?.working === true ? before.tabId : null
    try {
        while (!over.signal.aborted) {
            // Also what tells the browser that this worker is still at work.
            if ((await savedLentTab())?.id !== id) break
            let response: Response
            try {
                response = await callAsPerson(
                    `/api/assistant/lent-tab/${id}/next`,
                    send(
                        {
                            ...(report === undefined ? {} : { report }),
                            autonomy: (await savedSettings()).autonomy,
                        },
                        over.signal
                    )
                )
                if (response.status >= 502 && response.status <= 504)
                    throw new ConnectionError('offline')
            } catch (error) {
                if (over.signal.aborted) break
                if (error instanceof ConnectionError && error.problem === 'session_ended') break
                // The server restarts, or the network is away for a moment.
                away += 1
                if (away > 1) await chrome.storage.session.set({ [problemKey]: 'offline' })
                await pause(waitAfter(away), over.signal)
                continue
            }
            if (!response.ok) {
                await heardEnd(response)
                endings += 1
                notBefore = Date.now() + waitAfter(endings)
                break
            }
            endings = 0
            if (away > 1) {
                await chrome.storage.session.remove(problemKey)
                // The person may have changed page meanwhile.
                follow()
            }
            away = 0
            report = undefined
            const { order, working } = (await response.json()) as {
                order: LentTabOrder | null
                working: boolean
            }
            // The person changed page as this came: the server said which page it is about.
            await moving
            if (over.signal.aborted) break
            const loan = await savedLentTab()
            if (loan?.id === id && loan.working !== working) {
                await change(id, { working })
                if (!working) {
                    await releaseTab()
                    await mark(loan.tabId, false)
                    marked = null
                    // It follows the person again, from the page they look at now.
                    follow()
                }
            }
            if (order === null) continue
            const now = await savedLentTab()
            if (now?.id === id && now.tabId !== marked)
                await mark(now.tabId, true, beginner(id, over.signal)).catch(() => undefined)
            marked = now?.tabId ?? null
            try {
                const outcome = await Promise.race([
                    carryOut(id, connection, order, over.signal),
                    untilAborted(over.signal),
                ])
                report = { orderId: order.id, ...outcome }
            } catch {
                if (over.signal.aborted) break
                report = { orderId: order.id, refusal: 'failed' }
            }
        }
    } finally {
        chrome.storage.onChanged.removeListener(watch)
        const last = await savedLentTab()
        if (last?.id === id) await takeBack(id)
        await releaseTab()
        if (marked !== null && last?.tabId !== marked) await mark(marked, false)
        else if (last?.id === id) await mark(last.tabId, false)
        if (serving?.id === id) serving = null
        await callAsPerson(`/api/assistant/lent-tab?id=${id}`, { method: 'DELETE' }).catch(
            () => undefined
        )
        // The server ended it, after a restart or a long silence: the panel is still open.
        follow()
    }
}

/** The windows whose panel is open, the last one used at the end. */
const panels = new Map<chrome.runtime.Port, number>()

/** The person went to this window: the last one used that has a panel is the one they mean. */
function usedWindow(windowId: number) {
    const lines = [...panels].filter(([, of]) => of === windowId)
    for (const [line] of lines) {
        panels.delete(line)
        panels.set(line, windowId)
    }
    follow()
}

async function lookInFront(windowId: number, connection: Connection) {
    const [active] = await chrome.tabs.query({ active: true, windowId })
    // The panel opened as a page of its own is not what the person means: the page before it is.
    const own = active?.url?.startsWith(chrome.runtime.getURL('')) === true
    const before = own ? await savedLentTab() : null
    const tab =
        before?.tabId == null ? active : await chrome.tabs.get(before.tabId).catch(() => active)
    const address = tab?.url ?? ''
    const closed = await closedPage(address, connection)
    const front: FrontPage = {
        host: address === '' || closed === 'nothing' ? '' : new URL(address).host,
        address,
        closed,
    }
    const key = frontKey(windowId)
    if (JSON.stringify(await kept(key)) !== JSON.stringify(front))
        await chrome.storage.session.set({ [key]: front })
    return { tab, closed, address }
}

/** The level holds in Postdot too, where the server applies it: it hears of a change at once. */
async function tellLevel(): Promise<void> {
    const loan = await savedLentTab()
    if (loan === null) return
    const { autonomy } = await savedSettings()
    // Should this fail, the next request for an order says it too.
    await callAsPerson(`/api/assistant/lent-tab/${loan.id}/autonomy`, {
        ...send({ autonomy }),
        method: 'PUT',
    }).catch(() => undefined)
}

/** The change of page under way, which an order that arrives meanwhile waits for. */
let moving: Promise<void> = Promise.resolve()

/** Tells the server which page the person looks at. At work, the Assistant keeps to its own. */
async function moveTo(id: string, page: object, seen: Partial<LentTab>): Promise<void> {
    const told = await callAsPerson(`/api/assistant/lent-tab/${id}/page`, send(page)).catch(
        () => null
    )
    if (told?.status === 410) {
        await heardEnd(told)
        await takeBack(id)
        return
    }
    const answer = told?.ok ? ((await told.json()) as { shown: boolean }) : null
    if (answer?.shown === true) await change(id, seen)
}

/** Opens the browser to the Assistant, or moves it to the page the person looks at now. */
async function followNow(): Promise<void> {
    const connection = await savedConnection()
    const open = [...new Set(panels.values())]
    const loan = await savedLentTab()
    if (connection === null || open.length === 0) {
        // Work under way ends by itself: the person only closed the panel.
        if (loan !== null && (connection === null || !loan.working)) await takeBack(loan.id)
        return
    }
    const fronts = new Map<number, Awaited<ReturnType<typeof lookInFront>>>()
    for (const windowId of open) fronts.set(windowId, await lookInFront(windowId, connection))
    if ((await kept(pausedKey)) === true) return
    if (loan?.working) return serve(loan.id, connection)
    const windowId = open.at(-1)!
    const { tab, closed, address } = fronts.get(windowId)!
    const usable = closed === null && tab?.id !== undefined
    const seen = {
        windowId,
        tabId: usable ? tab.id! : null,
        origin: usable ? new URL(address).origin : null,
        address: usable ? address : null,
        title: usable ? (tab.title ?? '').slice(0, 300) : '',
        tabs: usable ? [tab.id!] : [],
    }
    const { autonomy } = await savedSettings()
    const page = { url: seen.address?.slice(0, 4_096) ?? null, title: seen.title, autonomy }
    if (loan !== null) {
        const same = loan.tabId === seen.tabId && loan.address === seen.address
        if (!same || loan.title !== seen.title || loan.windowId !== windowId) {
            moving = moveTo(loan.id, page, seen)
            await moving
        }
        return serve(loan.id, connection)
    }
    if ((await kept(elsewhereKey)) === true && !claimed) return
    const rest = notBefore - Date.now()
    if (rest > 0 && (!claimed || (await kept(problemKey)) === 'offline')) {
        setTimeout(follow, rest)
        return
    }
    const claim = claimed
    claimed = false
    const response = await callAsPerson('/api/assistant/lent-tab', send({ ...page, claim })).catch(
        (error: unknown) => {
            if (error instanceof ConnectionError && error.problem === 'offline') return null
            throw error
        }
    )
    if (response === null || response.status >= 500) {
        // The network is away, or the server starts: it comes back by itself.
        claimed = claim
        endings += 1
        const wait = waitAfter(endings)
        notBefore = Date.now() + wait
        await chrome.storage.session.set({ [problemKey]: 'offline' })
        setTimeout(follow, wait)
        return
    }
    if (response.status === 409) {
        await heardEnd(response)
        return
    }
    const answer = (await response.json().catch(() => ({}))) as {
        id?: string
        error?: { code?: string }
    }
    if (!response.ok || answer.id === undefined) {
        const code = answer.error?.code
        const problem: LendingProblem =
            code === 'labs_feature_disabled'
                ? 'work_off'
                : code === 'insufficient_api_key_permissions'
                  ? 'work_right'
                  : 'offline'
        await chrome.storage.session.set({ [problemKey]: problem })
        return
    }
    await chrome.storage.session.remove([problemKey, elsewhereKey])
    const id = answer.id
    const opened = await inTurn(async () => {
        // "Stop", or the panel closed, while the server answered.
        if ((await kept(pausedKey)) === true || panels.size === 0) return false
        await chrome.storage.session.set({
            [lentTabKey]: { id, ...seen, working: false } satisfies LentTab,
        })
        return true
    })
    if (opened) serve(id, connection)
}

let following: Promise<void> = Promise.resolve()
let asked = false

/** Looks again soon, once however many things changed. */
export function follow(): void {
    if (asked) return
    asked = true
    following = following
        .then(() => pause(80))
        .then(() => {
            asked = false
            return followNow()
        })
        .catch(() => undefined)
}

/** Once the connection is over, whoever ended it: nothing of it stays in the browser. */
async function leaveNothing(): Promise<void> {
    // The frame first: without the access to its page, nobody could take it away.
    await serving?.over
    await forgetPictures().catch(() => undefined)
    const { origins = [] } = await chrome.permissions.getAll().catch(() => ({ origins: [] }))
    if (origins.length > 0) await chrome.permissions.remove({ origins }).catch(() => undefined)
}

/** Follows the person for as long as the browser is open. */
export function followBrowser() {
    chrome.runtime.onConnect.addListener(line => {
        if (line.sender?.id !== chrome.runtime.id || !line.name.startsWith(panelLine)) return
        const windowId = Number(line.name.slice(panelLine.length))
        panels.set(line, windowId)
        line.onMessage.addListener((word: PanelWord) => {
            if (word !== 'used') claimed = true
            usedWindow(windowId)
        })
        line.onDisconnect.addListener(() => {
            panels.delete(line)
            follow()
        })
        follow()
    })
    chrome.storage.onChanged.addListener((changes, area) => {
        const left = area === 'local' ? changes[connectionKey] : undefined
        if (left !== undefined && left.newValue === undefined) void leaveNothing()
        const own = area === 'session' ? [pausedKey] : ['connection', 'settings']
        // Resume is a wish to have it here.
        if (area === 'session' && changes[pausedKey]?.oldValue === true) claimed = true
        if (own.some(key => key in changes)) follow()
        if (area === 'local' && 'settings' in changes) void tellLevel()
    })
    chrome.permissions.onAdded.addListener(follow)
    chrome.permissions.onRemoved.addListener(follow)
    chrome.tabs.onActivated.addListener(({ windowId }) => usedWindow(windowId))
    chrome.windows.onFocusChanged.addListener(usedWindow)
    chrome.tabs.onCreated.addListener(({ id: tabId, openerTabId }) => {
        // What a page of the Assistant opens is part of its work.
        void savedLentTab().then(async loan => {
            if (!loan?.working || tabId === undefined || openerTabId !== loan.tabId) return
            await change(loan.id, { tabId, tabs: [...loan.tabs, tabId].slice(-mostTabs) })
        })
    })
    chrome.tabs.onRemoved.addListener(tabId => {
        void savedLentTab().then(async loan => {
            if (loan === null || !loan.tabs.includes(tabId)) return
            const tabs = loan.tabs.filter(id => id !== tabId)
            const next = loan.tabId === tabId ? (tabs.at(-1) ?? null) : loan.tabId
            await change(loan.id, { tabs, tabId: next })
            follow()
        })
    })
    chrome.tabs.onUpdated.addListener((tabId, { status, url, title }) => {
        if (status !== 'complete' && url === undefined && title === undefined) return
        void savedLentTab().then(async loan => {
            // A new page has lost its frame.
            if (loan?.working && loan.tabId === tabId && status === 'complete')
                await mark(tabId, true, beginner(loan.id, new AbortController().signal)).catch(
                    () => undefined
                )
            follow()
        })
    })
    onTakenBack(() => void stopWorking())
    // This worker may be stopped and started again in the middle of a piece of work.
    void Promise.all([savedLentTab(), savedConnection()]).then(([loan, connection]) => {
        if (loan !== null && connection !== null) serve(loan.id, connection)
    })
}
