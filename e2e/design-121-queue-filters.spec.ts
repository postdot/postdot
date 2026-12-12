import { randomUUID } from 'node:crypto'

import { expect, test, type Page } from '@playwright/test'

import { createAuthenticatedProject } from './support/session'
type ComputedStyleView = {
    getComputedStyle: (element: unknown) => {
        overflowX: string
    }
}

test('wraps queue filters without introducing horizontal scrolling', async ({ page }) => {
    test.setTimeout(30_000)

    const suffix = randomUUID().slice(0, 8)
    await createAccountAndProject(page, suffix)
    await page.goto(page.url().replace(/\/overview$/, '/queue'))
    // Q5: an empty queue shows no tabs or filters.
    await expect(page.getByRole('tablist')).toHaveCount(0)
    await page.goto(`${page.url()}?filter=scheduled`)
    // ADR-103 §2: a sidebar destination has no return control.
    await expect(page.locator('main [data-page-header] a[aria-label^="Back to"]')).toHaveCount(0)

    await expect(page.getByRole('button', { name: 'Add channel', exact: true })).toHaveAttribute(
        'href',
        /\/channels\?add=true$/
    )
    const filterList = page.getByRole('tablist').first()
    await expect(filterList).toBeVisible()
    await expect(page.getByRole('tab', { name: 'Scheduled 0', exact: true })).toHaveText(
        'Scheduled'
    )

    for (const width of [1280, 768, 390]) {
        await page.setViewportSize({ width, height: 900 })
        const header = await page.locator('main [data-page-header]').evaluate(element => {
            const title = element.querySelector('h1')?.getBoundingClientRect()
            const action = element.querySelector('a[href*="/channels"]')?.getBoundingClientRect()
            const bounds = element.getBoundingClientRect()
            if (!title || !action) throw new Error('Queue header controls are missing')
            return {
                leftDelta: Math.abs(title.left - bounds.left),
                controlsOverlap:
                    action.left < title.right &&
                    action.top < title.bottom &&
                    action.bottom > title.top,
            }
        })
        expect(header.leftDelta).toBeLessThanOrEqual(1)
        expect(header.controlsOverlap).toBe(false)

        const metrics = await filterList.evaluate(element => {
            const view = element.ownerDocument.defaultView as unknown as ComputedStyleView
            const style = view.getComputedStyle(element)
            return {
                clientHeight: element.clientHeight,
                clientWidth: element.clientWidth,
                overflowX: style.overflowX,
                scrollHeight: element.scrollHeight,
                scrollWidth: element.scrollWidth,
            }
        })

        expect(metrics.overflowX).not.toBe('auto')
        expect(metrics.scrollWidth - metrics.clientWidth).toBeLessThanOrEqual(1)
        expect(metrics.scrollHeight).toBeGreaterThanOrEqual(metrics.clientHeight)
        expect(metrics.clientWidth).toBeGreaterThan(0)
    }

    // rc-journeys-01: at phone width a raw centre tap (no actionability
    // wait) must switch the queue tab, exactly like a finger tap.
    const draftsTab = page.getByRole('tab', { name: 'Drafts 0', exact: true })
    await expect(draftsTab).toBeVisible()
    const draftsBox = await draftsTab.boundingBox()
    if (draftsBox === null) throw new Error('The Drafts tab has no bounding box')
    await page.mouse.click(draftsBox.x + draftsBox.width / 2, draftsBox.y + draftsBox.height / 2)
    await expect(page).toHaveURL(/\/queue\?filter=draft$/)
    await expect(page.getByText('No drafts', { exact: true })).toBeVisible()
    await expect(page.locator('[data-publication-empty-state="true"]')).toBeVisible()
    await expect(page.locator('[data-publication-empty-illustration="true"]')).toHaveCount(1)
    await expect(page.getByText('Saved drafts will appear here.', { exact: true })).toHaveCount(0)

    await page.getByRole('tab', { name: 'All 0', exact: true }).click()
    await expect(page).toHaveURL(/\/queue$/)
    await expect(page.getByRole('tablist')).toHaveCount(0)
})

async function createAccountAndProject(page: Page, suffix: string): Promise<void> {
    await createAuthenticatedProject(page, {
        name: `E2E-121 filters project ${suffix}`,
        navigateToOverview: true,
    })
}
