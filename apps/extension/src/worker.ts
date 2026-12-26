import { captureKey, pageCapture, readPage, webAddress, type Capture } from './capture'
import { forgetPictures } from './pictures'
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

chrome.action.onClicked.addListener(tab => {
    // First, and without waiting: the browser opens the panel only during the press itself.
    void chrome.sidePanel.open({ windowId: tab.windowId })
    void capturePage(tab)
})

chrome.contextMenus.onClicked.addListener((info, tab) => {
    if (tab?.id === undefined) return
    void chrome.sidePanel.open({ windowId: tab.windowId })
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
