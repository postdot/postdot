import type { PanelHandover } from '@postdot/core/extension-panel'
import { optInNetwork } from '@postdot/core/page-actions'

import { captureText, pageCapture, readPage, webAddress } from './capture'
import { dropPicture, keepPicture, keptPicture, readPicture } from './pictures'
import { savedSettings } from './settings'

/**
 * What the person hands to Studio from the menu of a page (SPEC-031). The worker leaves it here, and
 * the panel of the same window gives it to Studio once Studio listens.
 */
type KeptHandover = Omit<PanelHandover, 'picture'>

export const handoverKey = (windowId: number) => `handover:${windowId}`

export async function keepHandover(
    tab: chrome.tabs.Tab,
    to: PanelHandover['to'],
    info: Pick<chrome.contextMenus.OnClickData, 'frameId' | 'selectionText' | 'srcUrl'>
): Promise<void> {
    const id = crypto.randomUUID()
    const target = { tabId: tab.id!, frameIds: [info.frameId ?? 0] }
    const network = optInNetwork(tab.url)
    const closed = network !== null && !(await savedSettings()).networks.includes(network)
    const result =
        info.srcUrl === undefined || closed
            ? null
            : await readPicture(target, info.srcUrl, to === 'assistant')
    const picture = result instanceof Blob ? result : null
    const pictureProblem = typeof result === 'string' ? result : undefined
    if (picture !== null) await keepPicture(id, picture)
    // Nothing runs in the pages of a site that forbids it: its tab says enough.
    const read = closed
        ? undefined
        : await chrome.scripting
              .executeScript({ target, func: readPage })
              .then(([result]) => result?.result)
              .catch(() => undefined)
    const page = pageCapture(read ?? { title: tab.title, address: tab.url }, info.selectionText)
    const text = [
        // The page kept its picture to itself: its address is what is left of it.
        info.srcUrl !== undefined && picture === null ? webAddress(info.srcUrl) : '',
        captureText(page),
    ]
        .filter(Boolean)
        .join('\n\n')
    await chrome.storage.session.set({
        [handoverKey(tab.windowId)]: { id, to, text, pictureProblem } satisfies KeptHandover,
    })
}

export async function savedHandover(windowId: number): Promise<PanelHandover | null> {
    const key = handoverKey(windowId)
    const kept = (await chrome.storage.session.get<Record<string, KeptHandover>>(key))[key]
    return kept === undefined ? null : { ...kept, picture: await keptPicture(kept.id) }
}

/** Studio has it. */
export async function forgetHandover(windowId: number, id: string): Promise<void> {
    await dropPicture(id)
    if ((await savedHandover(windowId))?.id === id)
        await chrome.storage.session.remove(handoverKey(windowId))
}
