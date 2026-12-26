import { refusesScripts } from '@postdot/core/assistant-browser'

import { captureKey, pageCapture, readPage, webAddress, type Capture } from './capture'
import { keepHandoff, savedHandoff, withPublishedPage } from './handoff'
import { followLentTab, pressedTabKey, type PressedTab } from './lent-tab'
import { forgetPictures } from './pictures'
import { openPanel } from './side-panel'
import { say } from './words'

/**
 * Turns a press on the icon or in the menu into a capture for the panel. It answers to the browser
 * alone: it listens to no page, and holds nothing between two presses.
 */

const menus = [
    { id: 'page', contexts: ['page'], word: 'menu_page' },
    { id: 'selection', contexts: ['selection'], word: 'menu_selection' },
    { id: 'picture', contexts: ['image'], word: 'menu_picture' },
] as const

chrome.runtime.onInstalled.addListener(() => {
    chrome.contextMenus.removeAll(() => {
        for (const { id, contexts, word } of menus)
            chrome.contextMenus.create({
                id,
                contexts: [...contexts],
                title: say(word),
                documentUrlPatterns: ['https://*/*', 'http://*/*'],
            })
    })
})

// The text being written lives as long as the browser. Its pictures must not outlive it.
chrome.runtime.onStartup.addListener(() => void forgetPictures())

async function leave(windowId: number, capture: Capture) {
    await chrome.storage.session.set({ [captureKey(windowId)]: capture })
}

async function capturePage(tab: chrome.tabs.Tab, frameId = 0, selection?: string) {
    const id = crypto.randomUUID()
    const tabId = tab.id
    if (tabId === undefined) return
    if (refusesScripts(tab.url)) {
        const page = { title: tab.title, address: tab.url }
        await leave(tab.windowId, pageCapture(page, { id, tabId, selection }))
        return
    }
    try {
        const [result] = await chrome.scripting.executeScript({
            target: { tabId, frameIds: [frameId] },
            func: readPage,
        })
        await leave(tab.windowId, pageCapture(result?.result, { id, tabId, selection }))
    } catch {
        await leave(tab.windowId, { kind: 'closed', id })
    }
}

/** The tab this press gave access to, which the person may now lend (SPEC-031, step 3). */
async function rememberPressed(tab: chrome.tabs.Tab) {
    if (tab.id === undefined) return
    const pressed: PressedTab = {
        tabId: tab.id,
        address: tab.url ?? '',
        title: tab.title ?? '',
    }
    await chrome.storage.session.set({ [pressedTabKey(tab.windowId)]: pressed })
}

/** Once the composer was opened, the icon points at the published post. Else it brings the page in. */
async function pressed(tab: chrome.tabs.Tab) {
    const handoff = await savedHandoff(tab.windowId)
    if (handoff?.started) {
        await keepHandoff(tab.windowId, withPublishedPage(handoff, tab.url))
        return
    }
    await keepHandoff(tab.windowId, null)
    await capturePage(tab)
}

chrome.action.onClicked.addListener((tab: chrome.tabs.Tab | null) => {
    // First, and without waiting: the browser opens the panel only during the press itself.
    openPanel(tab?.windowId)
    // Zen gives no tab on its start screen: there is no page to keep, but the panel still serves.
    if (tab === null) return
    void rememberPressed(tab)
    void pressed(tab)
})

chrome.contextMenus.onClicked.addListener((info, tab) => {
    if (tab?.id === undefined) return
    openPanel(tab.windowId)
    void rememberPressed(tab)
    // The menu says it adds to a post, so the post being written comes back.
    void keepHandoff(tab.windowId, null)
    if (info.menuItemId !== 'picture') {
        void capturePage(tab, info.frameId, info.selectionText)
        return
    }
    const source = info.srcUrl ?? ''
    // A picture made by the page itself has no web address, but the page can still read it.
    const readable = webAddress(source) !== '' || /^(blob:|data:image\/)/.test(source)
    void leave(
        tab.windowId,
        readable
            ? {
                  kind: 'picture',
                  id: crypto.randomUUID(),
                  tabId: tab.id,
                  frameId: info.frameId ?? 0,
                  source,
              }
            : { kind: 'closed', id: crypto.randomUUID() }
    )
})

followLentTab()
