import { randomUUID } from 'node:crypto'

import { expect, test } from '@playwright/test'

import { createAuthenticatedProject } from './support/session'

// Mention autocomplete in the composer: typing `@` plus two characters opens a
// suggestion list from the channel's own connection, the keyboard walks it and
// Enter inserts the provider handle. The channel connection answer is faked at
// the network boundary; everything above it is the real composer.

test('typing @ plus two characters suggests accounts and the keyboard inserts the handle', async ({
    page,
}) => {
    test.setTimeout(90_000)
    const { projectId } = await createAuthenticatedProject(page, {
        name: `Mentions ${randomUUID().slice(0, 8)}`,
        freshAccount: true,
        email: `mentions-${randomUUID()}@example.test`,
    })

    const channelResponse = await page.request.post(`/api/projects/${projectId}/channels`, {
        data: { name: 'Mention channel', profile: 'mastodon' },
    })
    expect(channelResponse.status()).toBe(201)

    // The channel's server answer, faked: the demo installation has no real
    // fediverse connection, so the suggestion read never leaves the browser.
    await page.route(/\/composer\/mentions\?/, route =>
        route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
                provider: 'mastodon',
                suggestions: [
                    {
                        id: '1',
                        handle: 'alice',
                        displayName: 'Alice Example',
                        avatarUrl: null,
                    },
                    {
                        id: '2',
                        handle: 'bob@remote.example',
                        displayName: 'Bob Remote',
                        avatarUrl: null,
                    },
                ],
            }),
        })
    )

    await page.goto(`/dashboard/projects/${projectId}/publications/new`)

    const editor = page.locator('#new-post-content')
    await editor.click()
    // Park the pointer away from the editor: a list opening under a stationary
    // cursor hovers an option and moves the active row, which is intended.
    await page.mouse.move(5, 5)
    await page.keyboard.type('Hello @al')

    const listbox = page.getByRole('listbox')
    await expect(listbox).toBeVisible()
    const options = page.getByRole('option')
    await expect(options).toHaveCount(2)
    await expect(options.first()).toContainText('Alice Example')
    await expect(options.first()).toContainText('@alice')
    await expect(options.first()).toHaveAttribute('aria-selected', 'true')

    // Arrow keys walk the list, Enter inserts the provider handle format.
    await page.keyboard.press('ArrowDown')
    await expect(options.nth(1)).toHaveAttribute('aria-selected', 'true')
    await page.keyboard.press('Enter')
    await expect(listbox).toBeHidden()
    await expect(editor).toContainText('Hello @bob@remote.example')

    // Escape dismisses an open list without inserting anything.
    await page.keyboard.type(' @al')
    await expect(listbox).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(listbox).toBeHidden()
    await expect(editor).toContainText('@al')
})
