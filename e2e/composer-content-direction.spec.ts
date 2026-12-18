/* cspell:disable — the paragraph words this spec types and asserts are Arabic. */
import { randomUUID } from 'node:crypto'

import { expect, test } from '@playwright/test'

import { createAuthenticatedProject } from './support/session'

// Post content reads in its own direction, not the interface locale's: on an Arabic
// (RTL) page a Latin paragraph still computes ltr, and an Arabic paragraph computes rtl,
// in the composer editor and in the platform preview body alike.

test.use({ locale: 'ar-EG', timezoneId: 'UTC' })

test('a Latin paragraph on an Arabic page computes ltr and an Arabic one rtl', async ({ page }) => {
    test.setTimeout(90_000)
    const { projectId } = await createAuthenticatedProject(page, {
        name: `Content direction ${randomUUID().slice(0, 8)}`,
        freshAccount: true,
        email: `content-direction-${randomUUID()}@example.test`,
    })

    const channelResponse = await page.request.post(`/api/projects/${projectId}/channels`, {
        data: { name: 'Direction channel', profile: 'mastodon' },
    })
    expect(channelResponse.status()).toBe(201)

    await page.goto(`/dashboard/projects/${projectId}/publications/new`)

    const editor = page.locator('#new-post-content')
    await editor.click()
    await page.keyboard.type('Field notes from the gauge')

    // The composer paragraph follows its own text, not the RTL page.
    const latinParagraph = editor.locator('p').first()
    await expect(latinParagraph).toHaveText('Field notes from the gauge')
    await expect(latinParagraph).toHaveCSS('direction', 'ltr')

    // The platform preview body follows the same rule.
    const previewBody = page.locator('[data-publication-preview-content]').first()
    await expect(previewBody).toHaveCSS('direction', 'ltr')

    // A second paragraph in Arabic computes rtl on the same RTL page.
    await page.keyboard.press('Enter')
    await page.keyboard.type('ملاحظات الحقل')
    const arabicParagraph = editor.locator('p').nth(1)
    await expect(arabicParagraph).toHaveText('ملاحظات الحقل')
    await expect(arabicParagraph).toHaveCSS('direction', 'rtl')
})
