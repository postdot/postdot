import { createPageActions } from './act'

/** Put once in each page of a lent tab, in the extension's own world: no page can call it. */
declare global {
    var postdotTab: ReturnType<typeof createPageActions> | undefined
    var postdotFrame: { show(words: string): void; hide(): void } | undefined
}

globalThis.postdotTab ??= createPageActions()

globalThis.postdotFrame ??= (() => {
    let host: HTMLElement | null = null
    return {
        /** Says in the page itself that the Assistant may act there. The page may hide it. */
        show(words) {
            host?.remove()
            host = document.createElement('postdot-frame')
            const shadow = host.attachShadow({ mode: 'closed' })
            const frame = document.createElement('div')
            frame.style.cssText =
                'position:fixed;inset:0;z-index:2147483647;pointer-events:none;box-shadow:inset 0 0 0 3px #16a34a'
            const label = document.createElement('div')
            label.textContent = words
            label.style.cssText =
                'position:absolute;inset-block-end:0;inset-inline-start:0;max-width:80%;padding:4px 10px;background:#166534;color:#fff;font:500 12px/18px system-ui,sans-serif'
            frame.append(label)
            shadow.append(frame)
            // Beside the body, so its words are not among those of the page.
            document.documentElement.append(host)
        },
        hide() {
            host?.remove()
            host = null
        },
    }
})()
