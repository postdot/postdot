import { expect, test } from '@playwright/test'

import de from '../apps/web/messages/de.json' with { type: 'json' }
import { createAuthenticatedProject } from './support/session'

test('the actions of a page stay on a small phone when their words are long', async ({ page }) => {
    await createAuthenticatedProject(page)
    await page.addInitScript(() => localStorage.setItem('PARAGLIDE_LOCALE', 'de'))
    await page.setViewportSize({ width: 360, height: 780 })
    await page.goto('/dashboard/preferences/api-keys')
    const create = page.getByRole('button', { name: de.api_keys_create }).first()
    await expect(create).toBeVisible()
    const box = (await create.boundingBox())!
    expect(box.x).toBeGreaterThanOrEqual(0)
    expect(box.x + box.width).toBeLessThanOrEqual(360)
})
