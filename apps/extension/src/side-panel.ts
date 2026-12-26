/** Firefox and its relatives show the panel in their sidebar, under another name. */
interface SidebarAction {
    open(): Promise<void>
}

/**
 * Opens the panel beside the page. To call first in a press, without waiting for anything: the
 * browser refuses it afterwards.
 */
export function openPanel(windowId: number | undefined): void {
    const { sidebarAction } = chrome as typeof chrome & { readonly sidebarAction?: SidebarAction }
    if (sidebarAction !== undefined) void sidebarAction.open()
    else if (windowId !== undefined) void chrome.sidePanel.open({ windowId })
}
