import { keepHandover } from './handover'
import { followBrowser } from './lent-tab'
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

chrome.action.onClicked.addListener((tab: chrome.tabs.Tab | null) => {
    // First, and without waiting: the browser opens the panel only during the press itself.
    // Zen gives no tab on its start screen.
    openPanel(tab?.windowId)
})

chrome.contextMenus.onClicked.addListener((info, tab) => {
    if (tab?.id === undefined) return
    openPanel(tab.windowId)
    void keepHandover(tab, info.menuItemId === 'post' ? 'post' : 'assistant', info)
})

followBrowser()
