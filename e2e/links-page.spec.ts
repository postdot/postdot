import { randomUUID } from 'node:crypto'

import { expect, test } from '@playwright/test'

import en from '../apps/web/messages/en.json' with { type: 'json' }
import { AxeBuilder } from './support/accessibility'
import { createAuthenticatedProject } from './support/session'

// The whole life of a links page, against the server as it is: written and ordered in Studio,
// opened by somebody without an account, then closed to them at once.

test('a links page is made, opened to everybody, put in order and closed again', async ({
    browser,
    page,
}) => {
    test.setTimeout(90_000)
    const name = `field-notes-${randomUUID().slice(0, 8)}`
    const { projectId } = await createAuthenticatedProject(page, {
        name: 'Field notes',
        freshAccount: true,
        email: `links-page-${randomUUID()}@example.test`,
    })
    const channels: string[] = []
    for (const channel of ['Print', 'Press']) {
        const response = await page.request.post(`/api/projects/${projectId}/channels`, {
            data: { name: channel },
        })
        channels.push(((await response.json()) as { channel: { id: string } }).channel.id)
    }
    await page.goto(`/dashboard/projects/${projectId}/links-page`)

    // Turning it on for the first time proposes the channels that are open to everybody.
    for (const channel of ['Print', 'Press'])
        await expect(page.getByRole('checkbox', { name: channel })).toBeChecked()
    await page.getByRole('checkbox', { name: 'Press' }).click()

    await page.getByLabel(en.browser_address, { exact: true }).first().fill(name)
    await page.getByLabel(en.bluesky_link_card_description).fill('A quarterly about coasts.')
    for (const [text, url] of [
        ['Read the summer issue', 'example.com/summer'],
        ['Write to us', 'mailto:hello@example.com'],
    ] as const) {
        await page.getByRole('button', { name: en.links_page_add_label }).click()
        const link = page.locator('[data-link]').last()
        await link.getByLabel(en.signatures_text_label).fill(text)
        await link.getByLabel(en.browser_address).fill(url)
    }

    // The preview is the page itself, before anything is saved.
    const preview = page.frameLocator('[data-links-page-frame]')
    await expect(preview.getByRole('heading', { name: 'Field notes' })).toBeVisible()
    await expect(preview.getByRole('link', { name: 'Write to us' })).toBeVisible()
    const visitors = await browser.newContext()
    const visitor = await visitors.newPage()
    const address = new URL(`/l/${name}`, page.url()).href
    expect((await visitor.goto(address))?.status()).toBe(404)

    const open = page.getByRole('switch', { name: en.links_page_public_label })
    await open.click()
    await expect(open).toBeChecked()
    expect((await visitor.goto(address))?.status()).toBe(200)
    const links = visitor.getByRole('navigation', { name: 'Links' }).getByRole('link')
    await expect(links).toHaveText(['Read the summer issue', 'Write to us'])
    await expect(links.first()).toHaveAttribute('href', 'https://example.com/summer')
    expect((await new AxeBuilder({ page: visitor }).analyze()).violations).toEqual([])
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])

    // From the keyboard: the handle keeps the focus as its row goes up.
    const handle = page.getByRole('button', {
        name: en.links_page_move_label.replace('{name}', 'Write to us'),
    })
    await handle.press('ArrowUp')
    await expect(handle).toBeFocused()
    await page.getByRole('button', { name: en.common_save, exact: true }).click()
    await expect(page.locator('[data-unsaved-changes-bar]')).toHaveCount(0)
    await visitor.reload()
    await expect(links).toHaveText(['Write to us', 'Read the summer issue'])

    // And dragged back down.
    const other = page.locator('[data-link]').last()
    const [from, to] = [await handle.boundingBox(), await other.boundingBox()]
    await handle.hover()
    await page.mouse.down()
    await page.mouse.move(from!.x + 8, to!.y + to!.height, { steps: 8 })
    await page.mouse.up()
    await expect(
        page.locator('[data-link]').last().getByLabel(en.signatures_text_label)
    ).toHaveValue('Write to us')

    await open.click()
    await expect(open).not.toBeChecked()
    expect((await visitor.goto(address))?.status()).toBe(404)
    await visitors.close()
})
