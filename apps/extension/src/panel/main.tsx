import { createRoot } from 'react-dom/client'

import './panel.css'
import { App } from './app'

const page = document.documentElement
page.lang = chrome.i18n.getUILanguage()
page.dir = chrome.i18n.getMessage('@@bidi_dir') === 'rtl' ? 'rtl' : 'ltr'

const dark = matchMedia('(prefers-color-scheme: dark)')
const applyTheme = () => {
    page.classList.toggle('dark', dark.matches)
    page.style.colorScheme = dark.matches ? 'dark' : 'light'
}
applyTheme()
dark.addEventListener('change', applyTheme)

// Nothing of this extension runs in pages. Closed all the same, should that change one day.
// Older Firefox has no such setting. No content script is declared there either.
void chrome.storage.local.setAccessLevel?.({ accessLevel: 'TRUSTED_CONTEXTS' })

const { id: windowId } = await chrome.windows.getCurrent()
createRoot(document.getElementById('root')!).render(<App windowId={windowId!} />)
