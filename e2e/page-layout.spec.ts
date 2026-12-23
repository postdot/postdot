import { expect, test, type Page } from '@playwright/test'

import en from '../apps/web/messages/en.json' with { type: 'json' }
import { createAuthenticatedProject } from './support/session'

/** The empty space on each side of a page's column, inside the area beside the sidebar. */
async function sides(page: Page) {
    return page.locator('[data-page-column]').evaluate(column => {
        const area = column.closest('main')!.getBoundingClientRect()
        const box = column.getBoundingClientRect()
        const title = document.querySelector('main [data-page-header]')!.getBoundingClientRect()
        return {
            left: box.left - area.left,
            right: area.right - box.right,
            title: title.left - box.left,
        }
    })
}

test('a bounded page sits in the middle of a wide window, its title over its content', async ({
    page,
}) => {
    await page.setViewportSize({ width: 1920, height: 1000 })
    const { projectId } = await createAuthenticatedProject(page)
    for (const path of [
        'overview',
        'inbox',
        'ideas',
        'channels',
        'publications/new',
        'settings',
        'access',
        'tags',
        'activity',
    ]) {
        await page.goto(`/dashboard/projects/${projectId}/${path}`)
        await expect(page.locator('main h1').first()).toBeVisible()
        await expect
            .poll(async () => {
                const { left, right, title } = await sides(page)
                return left > 100 && Math.abs(left - right) <= 1 && Math.abs(title) <= 1
            }, path)
            .toBe(true)
    }
})

test('searching the inbox keeps the field while the results load', async ({ page }) => {
    const { projectId } = await createAuthenticatedProject(page)
    let answer: Promise<void> = Promise.resolve()
    await page.route(`**/api/projects/${projectId}/inbox**`, async route => {
        await answer
        await route.fulfill({
            json: { comments: [], total: 3, unrepliedCount: 2, nextOffset: null },
        })
    })
    await page.goto(`/dashboard/projects/${projectId}/inbox`)
    const search = page.getByRole('searchbox', { name: en.inbox_search_label })
    let release = () => {}
    await expect(search).toBeVisible()
    answer = new Promise(resolve => (release = resolve))
    const asked = page.waitForRequest(request => /inbox\?.*q=fer/.test(request.url()))
    await search.pressSequentially('fer')
    await asked
    await page.keyboard.type('ry')
    await expect(search).toHaveValue('ferry')
    await expect(search).toBeFocused()
    release()
})
