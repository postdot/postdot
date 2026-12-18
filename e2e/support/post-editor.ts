import { expect, type Locator, type Page } from '@playwright/test'

/**
 * Helpers for the shared post editor (SPEC-013): an "All channels" tab for the post text,
 * one tab per channel for that channel's version, content options and lifecycle under it.
 */

/** The editor of the active tab: the post text on "All channels", the channel text otherwise. */
export function composerText(page: Page): Locator {
    return page.getByRole('textbox', { name: /^(Content|Channel content)$/ })
}

/**
 * Replaces the active composer text as a person would.
 *
 * The composer is a ProseMirror editor, and `fill()` only focuses it: the insert
 * then follows ProseMirror's own selection, which still sits at the start of a
 * channel editor opened for the first time. The typed text lands before the
 * existing paragraph instead of replacing it, intermittently, depending on
 * whether ProseMirror had synced the DOM selection yet. Clicking first, selecting
 * all through the keymap and inserting through the keyboard keeps the editor's
 * selection authoritative, so the document is replaced.
 *
 * `assertText` is off only where a journey compares the exact stored bytes: this
 * assertion normalizes whitespace, so a text whose own whitespace is the contract
 * checks the draft through the API instead.
 */
export async function replaceComposerText(
    page: Page,
    text: string,
    { assertText = true }: { readonly assertText?: boolean } = {}
): Promise<Locator> {
    const editor = composerText(page)
    await editor.click()
    await page.keyboard.press('ControlOrMeta+a')
    await page.keyboard.insertText(text)
    if (assertText) await expect(editor).toHaveText(text)
    return editor
}

/** The media of the active tab, under its editor (thumbnails, order and descriptions). */
export function composerMedia(page: Page): Locator {
    return page.locator('[data-new-publication-editor="true"] > [data-media-picker="true"]')
}

/**
 * Opens a media item's optional description from its "ALT" badge and returns the field.
 * Press Escape to close it; the description saves as it is typed.
 */
export async function openMediaDescription(page: Page, filename: string): Promise<Locator> {
    await composerMedia(page)
        .getByRole('button', { name: new RegExp(`description (of|for) ${filename}$`) })
        .click()
    const field = page.getByRole('textbox', { name: 'Alt text', exact: true })
    await expect(field).toBeVisible()
    return field
}

/** Opens the "All channels" tab, whose editor holds the post text shared by every channel. */
export async function openAllChannels(page: Page): Promise<Locator> {
    const tab = page.getByRole('button', { name: 'All channels', exact: true })
    if ((await tab.getAttribute('aria-pressed')) !== 'true') await tab.click()
    await expect(tab).toHaveAttribute('aria-pressed', 'true')
    return composerText(page)
}

/**
 * Opens a channel's tab and returns its text editor. A channel published by hand or finished
 * opens as the platform shows it (UX-774); `edit` switches an editable one to its editor.
 */
export async function openChannel(
    page: Page,
    channelName: string,
    { edit = true }: { readonly edit?: boolean } = {}
): Promise<Locator> {
    const tab = page.locator('[data-channel-selected-button]').filter({
        has: page.getByText(channelName, { exact: true }),
    })
    if ((await tab.getAttribute('aria-pressed')) !== 'true') await tab.click()
    await expect(tab).toHaveAttribute('aria-pressed', 'true')
    if (edit) await editActiveChannel(page)
    return composerText(page)
}

/**
 * Switches the active channel from its read view to its editor when it opened in one (a
 * channel published by hand). A draft already opens in its editor.
 */
export async function editActiveChannel(page: Page): Promise<Locator> {
    const edit = page.locator('[data-channel-edit]')
    await page.locator('[data-channel-active]').waitFor()
    if (await edit.isVisible()) {
        await edit.click()
        await expect(page.locator('[data-channel-read-view]')).toHaveCount(0)
    }
    return composerText(page)
}

/** Opens the active channel's "Content options" (language, thread, poll, provider fields). */
export async function openContentOptions(page: Page): Promise<Locator> {
    const options = page.locator('[data-post-channel-panel] [data-publication-customization]')
    // Thread and options live in the writing card; this panel remains only for advanced fields.
    if ((await options.count()) === 0) return page.locator('[data-post-channel-panel]')
    if ((await options.getAttribute('open')) === null) {
        await options.locator(':scope > summary').click()
    }
    await expect(options).toHaveAttribute('open', '')
    return options
}

/** Opens a channel option chip (visibility, poll, tags...) and returns its popover. */
export async function openChannelOption(page: Page, path: string): Promise<Locator> {
    await page.locator(`[data-channel-option="${path}"]`).click()
    const popover = page.locator('[data-slot="popover-content"]').last()
    await expect(popover).toBeVisible()
    return popover
}

/** The single action that applies every pending change. */
export function saveButton(page: Page): Locator {
    return page.locator('[data-post-save]')
}

/** The active channel's state strip and actions, above the editor. */
export function channelStatus(page: Page): Locator {
    return page.locator('[data-post-channel-status]')
}

/** Resolves when the editor has written its pending changes through the composition route. */
export function compositionSaved(page: Page) {
    return page.waitForResponse(
        response =>
            response.url().endsWith('/composition') &&
            response.request().method() === 'PUT' &&
            response.ok()
    )
}
