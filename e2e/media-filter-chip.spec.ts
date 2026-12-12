import { expect, test } from '@playwright/test'

import { createAuthenticatedProject, uploadProjectMedia } from './support/session'

test('media filter chip remove button clears the filter (verify-04)', async ({ page }) => {
    const project = await createAuthenticatedProject(page)
    // The toolbar only renders from two assets up.
    await uploadProjectMedia(page, project.projectId, 'chip-proof.png')
    await uploadProjectMedia(page, project.projectId, 'chip-proof-second.png')

    await page.goto(`/dashboard/projects/${project.projectId}/media`)

    await page.locator('[data-filter-menu="true"]').click()
    await page.getByRole('menuitemradio', { name: 'Videos' }).click()

    const remove = page.getByRole('button', { name: 'Remove filter File type Videos' })
    await expect(remove).toBeVisible()

    await remove.click()

    await expect(remove).toHaveCount(0)
})
