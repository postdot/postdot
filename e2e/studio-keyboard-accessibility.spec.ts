import { randomUUID } from 'node:crypto'

import { expect, test } from '@playwright/test'

import en from '../apps/web/messages/en.json' with { type: 'json' }
import { createAuthenticatedProject } from './support/session'

test('write, choose channels and schedule a post using only the keyboard', async ({ page }) => {
    const { projectId } = await createAuthenticatedProject(page)
    for (const prefix of ['Mastodon', 'LinkedIn']) {
        const created = await page.request.post(`/api/projects/${projectId}/channels`, {
            data: { name: `${prefix} ${randomUUID().slice(0, 6)}` },
        })
        expect(created.status()).toBe(201)
    }

    await page.goto(`/dashboard/projects/${projectId}/publications/new`)
    await expect(page.locator('[data-new-publication-form]')).toHaveAttribute('aria-busy', 'false')

    // Add the second available channel via keyboard activation.
    const availableChannel = page.locator('[data-channel-available]').first()
    await availableChannel.press('Enter')
    await expect(
        page.getByRole('button', { name: en.publication_new_common_tab, exact: true })
    ).toHaveAttribute('aria-pressed', 'true')

    // Opening a dialog with an auto-focused field and pressing Escape returns focus to its trigger.
    const newChannelTrigger = page.getByRole('button', {
        name: en.channel_new_ellipsis,
        exact: true,
    })
    await newChannelTrigger.press('Enter')
    await expect(page.getByRole('dialog')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(newChannelTrigger).toBeFocused()

    // Write post body via keyboard.
    const textbox = page.getByRole('textbox', {
        name: en.publication_new_source_content,
        exact: true,
    })
    await textbox.focus()
    await page.keyboard.type('Scheduled by keyboard only.')

    // Open and dismiss the date picker with keyboard, verifying focus returns to its trigger.
    const disclosure = page.locator('[data-publication-schedule-disclosure] > summary')
    await disclosure.press('Enter')
    const dateTrigger = page
        .locator('[data-publication-schedule-disclosure] button[aria-haspopup="dialog"]')
        .first()
    await expect(dateTrigger).toBeVisible()
    await dateTrigger.press('Enter')
    await expect(page.getByRole('grid')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(dateTrigger).toBeFocused()

    // Submit via keyboard on the primary schedule button and land on the created post page.
    const scheduleButton = page.locator('[data-new-publication-form] button[type="submit"]').first()
    await scheduleButton.press('Enter')
    await expect(page).toHaveURL(new RegExp(`/dashboard/projects/${projectId}/posts/`))
})
