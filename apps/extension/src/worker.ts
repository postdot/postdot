import { keepHandover } from './handover'
import { followLentTab, pressedTabKey, type PressedTab } from './lent-tab'
import { forgetPictures } from './pictures'
import { openPanel } from './side-panel'
import { say } from './words'

/**
 * Turns a press on the icon or in the menu into something for the panel, and carries out the orders
 * of the Assistant. It answers to the browser alone: it listens to no page.
 */

const menus = [
    { id: 'assistant', word: 'menu_assistant' },
    { id: 'post', word: 'menu_post' },
] as const

chrome.runtime.onInstalled.addListener(() => {
    chrome.contextMenus.removeAll(() => {
        for (const { id, word } of menus)
            chrome.contextMenus.create({
                id,
                contexts: ['page', 'selection', 'image'],
                title: say(word),
                documentUrlPatterns: ['https://*/*', 'http://*/*'],
            })
    })
})

// A picture that was never handed over must not outlive the browser.
chrome.runtime.onStartup.addListener(() => void forgetPictures())

/** The tab this press gave access to: the one where the person wants the Assistant. */
async function rememberPressed(tab: chrome.tabs.Tab) {
    if (tab.id === undefined) return
    const pressed: PressedTab = {
        id: crypto.randomUUID(),
        tabId: tab.id,
        address: tab.url ?? '',
        title: tab.title ?? '',
        fresh: true,
    }
    await chrome.storage.session.set({ [pressedTabKey(tab.windowId)]: pressed })
}

chrome.action.onClicked.addListener((tab: chrome.tabs.Tab | null) => {
    // First, and without waiting: the browser opens the panel only during the press itself.
    openPanel(tab?.windowId)
    // Zen gives no tab on its start screen: there is no page to work on, but the panel still serves.
    if (tab !== null) void rememberPressed(tab)
})

chrome.contextMenus.onClicked.addListener((info, tab) => {
    if (tab?.id === undefined) return
    openPanel(tab.windowId)
    void rememberPressed(tab)
    void keepHandover(tab, info.menuItemId === 'post' ? 'post' : 'assistant', info)
})

followLentTab()
