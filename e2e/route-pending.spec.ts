import { expect, test } from '@playwright/test'

import { createAuthenticatedProject } from './support/session'

// One router-level pending signal for slow navigations: the previous page
// stays visible under a thin line, the main region reports busy, and fast
// navigations show nothing at all.

const pendingBar = '[data-route-pending="true"]'

test('a slow route chunk shows the pending bar, marks main busy, then clears', async ({ page }) => {
    // The Planning entry opens the view the person left it in.
    await page.addInitScript(() => localStorage.setItem('postdot-planning-view', 'list'))
    await createAuthenticatedProject(page, { navigateToOverview: true })

    // Hold every Queue script module back until the test releases it, so the
    // navigation commit waits on that release. The pending state is proven while
    // the hold is still up: the commit replaces <main>, and the busy attribute
    // belongs to the old region, so asserting it afterwards races the commit.
    let releaseHold = () => {}
    const hold = new Promise<void>(resolve => {
        releaseHold = resolve
    })
    await page.route('**/*', async route => {
        const url = new URL(route.request().url())
        if (route.request().resourceType() !== 'script' || !url.pathname.includes('queue')) {
            return route.continue()
        }
        await hold
        try {
            await route.continue()
        } catch {
            // The router abandoned the load; Playwright disposed the route.
        }
    })

    const queueLink = page.getByRole('link', { name: 'Planning', exact: true })
    await expect(queueLink).toBeVisible()
    await queueLink.click()

    await expect(page.locator(pendingBar)).toBeVisible()
    await expect(page.getByRole('main')).toHaveAttribute('aria-busy', 'true')

    releaseHold()
    await expect(page).toHaveURL(/\/queue$/)
    await expect(page.locator(pendingBar)).toHaveCount(0)
    await expect(page.getByRole('main')).toHaveAttribute('aria-busy', 'false')
    await expect(page.getByRole('link', { name: 'Planning', exact: true })).toHaveAttribute(
        'aria-current',
        'page'
    )
})

test('a fast navigation shows no pending bar', async ({ page }) => {
    // The Planning entry opens the view the person left it in.
    await page.addInitScript(() => localStorage.setItem('postdot-planning-view', 'list'))
    await createAuthenticatedProject(page, { navigateToOverview: true })

    // Load the Queue chunk once so later navigations commit immediately.
    await page.getByRole('link', { name: 'Planning', exact: true }).click()
    await expect(page).toHaveURL(/\/queue$/)
    await page.getByRole('link', { name: 'Overview', exact: true }).click()
    await expect(page).toHaveURL(/\/overview$/)

    // Watch for the bar from here on; both chunks are loaded, so the next
    // navigation must never raise it, not even for a flash.
    await page.evaluate(() => {
        const target = window as unknown as { __routePendingSeen?: boolean }
        target.__routePendingSeen = document.querySelector('[data-route-pending="true"]') !== null
        new MutationObserver(() => {
            if (document.querySelector('[data-route-pending="true"]')) {
                target.__routePendingSeen = true
            }
        }).observe(document.body, { childList: true, subtree: true })
    })

    await page.getByRole('link', { name: 'Planning', exact: true }).click()
    await expect(page).toHaveURL(/\/queue$/)
    await page.getByRole('link', { name: 'Overview', exact: true }).click()
    await expect(page).toHaveURL(/\/overview$/)

    await expect
        .poll(() =>
            page.evaluate(
                () => (window as unknown as { __routePendingSeen?: boolean }).__routePendingSeen
            )
        )
        .toBe(false)
    await expect(page.locator(pendingBar)).toHaveCount(0)
})
