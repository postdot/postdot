import { randomUUID } from 'node:crypto'

import { expect, test } from '@playwright/test'

import en from '../apps/web/messages/en.json' with { type: 'json' }
import fr from '../apps/web/messages/fr.json' with { type: 'json' }
import { openLanguageMenu } from './locale'
import { captureEvidenceScreenshot } from './support/evidence'
import { createAuthenticatedProject } from './support/session'

/**
 * The preview tells the truth about what a channel will publish: it cuts the text where the
 * platform's own feed stops showing it, and it names, once, what will not publish. Both
 * readings come from the channel's rules, which are the rules publishing compiles.
 */
test('the preview cuts X text where X does and names what will not publish', async ({
    page,
}, info) => {
    test.setTimeout(90_000)

    const suffix = randomUUID().slice(0, 8)
    const { projectId } = await createAuthenticatedProject(page, {
        name: `E2E preview fidelity ${suffix}`,
    })
    const channelName = `E2E X fidelity ${suffix}`
    const created = await page.request.post(`/api/projects/${projectId}/channels`, {
        data: { name: channelName, profile: 'x' },
    })
    expect(created.status()).toBe(201)

    await page.goto(`/dashboard/projects/${projectId}/publications/new`)
    const source = page.getByRole('textbox', { name: 'Content', exact: true })
    await expect(source).toBeVisible()
    // 150 CJK characters weigh 300 on X: 20 weighted characters past the 280 limit.
    await source.fill('日'.repeat(150))

    const preview = page.locator('[data-publication-draft-preview]')
    const body = preview.locator('[data-publication-preview-content]')
    // The fold shows exactly what publishes: 140 characters fill X's weighted limit.
    await expect(body).toHaveText(`${'日'.repeat(140)}… ${en.preview_text_continues}`)

    const leftOut = preview.locator('[data-preview-left-out]')
    await expect(leftOut).toContainText(en.preview_left_out_label)
    await expect(leftOut).toContainText('20 characters past the 280-character limit')
    await captureEvidenceScreenshot(page, info, 'x-preview-left-out-en.png')

    // The same line in French, from the translated catalog.
    await openLanguageMenu(page)
    await page.getByRole('menuitem', { name: 'Français', exact: true }).click()
    await expect(leftOut).toContainText(fr.preview_left_out_label)
    await expect(leftOut).toContainText('20 caractères au-delà de la limite de 280 caractères')
    await captureEvidenceScreenshot(page, info, 'x-preview-left-out-fr.png')
})

test('a post that fits its channel shows no left-out line', async ({ page }) => {
    test.setTimeout(90_000)

    const { projectId } = await createAuthenticatedProject(page, {
        name: `E2E preview fits ${randomUUID().slice(0, 8)}`,
    })
    const created = await page.request.post(`/api/projects/${projectId}/channels`, {
        data: { name: 'Fitting X channel', profile: 'x' },
    })
    expect(created.status()).toBe(201)

    await page.goto(`/dashboard/projects/${projectId}/publications/new`)
    const source = page.getByRole('textbox', { name: 'Content', exact: true })
    await source.fill('A short post that publishes as written.')
    await expect(page.locator('[data-publication-preview-content]')).toHaveText(
        'A short post that publishes as written.'
    )
    await expect(page.locator('[data-preview-left-out]')).toHaveCount(0)
})
