import { randomUUID } from 'node:crypto'

import { expect, type Page, test } from '@playwright/test'

import { openPlanningList } from './support/session'

// QA 0.7.0 fixes: the phone header New post entry (S1), the phone queue tab
// strip (S2), the month picker year digits (P1), the week chip title (P2) and
// the bulk reschedule wording (P3). Each test drives the real page the way a
// person reaches it: API only for the data, the interface for the assertion.

test.use({ hasTouch: true, timezoneId: 'UTC' })

async function setupProject(page: Page) {
    const suffix = randomUUID().slice(0, 8)
    const signup = await page.request.post('/api/auth/sign-up/email', {
        data: {
            name: 'QA fixes reviewer',
            email: `qa070-${suffix}@example.test`,
            password: 'qa070-fixes-password',
        },
    })
    expect(signup.status()).toBe(200)
    const created = await page.request.post('/api/projects', {
        data: { name: `QA 0.7.0 fixes ${suffix}` },
    })
    expect(created.status()).toBe(201)
    const { project } = (await created.json()) as { project: { id: string } }
    const channelIds: string[] = []
    for (const name of ['First channel', 'Second channel']) {
        const channelResponse = await page.request.post(`/api/projects/${project.id}/channels`, {
            data: { name },
        })
        expect(channelResponse.status()).toBe(201)
        const { channel } = (await channelResponse.json()) as { channel: { id: string } }
        channelIds.push(channel.id)
    }
    // One post on both channels, scheduled tomorrow at 9:00: one selected post
    // is two channel publications, and the week view always contains it.
    const tomorrow = new Date(Date.now() + 86_400_000)
    tomorrow.setHours(9, 0, 0, 0)
    const dateKey = [
        tomorrow.getFullYear(),
        String(tomorrow.getMonth() + 1).padStart(2, '0'),
        String(tomorrow.getDate()).padStart(2, '0'),
    ].join('-')
    const postResponse = await page.request.post(`/api/projects/${project.id}/posts`, {
        data: {
            sourceContent: {
                body: { format: 'plain_text', text: 'A post on two channels for the QA fixes' },
                media: [],
            },
            publications: channelIds.map(channelId => ({
                channelId,
                deliveryMode: 'manual',
                scheduledAt: tomorrow.getTime(),
            })),
        },
    })
    expect(postResponse.ok()).toBe(true)
    return { projectId: project.id, dateKey }
}

test('phone header New post opens the composer from Overview and Queue', async ({ page }) => {
    test.setTimeout(120_000)
    const { projectId } = await setupProject(page)
    await page.setViewportSize({ width: 390, height: 844 })

    await page.goto(`/dashboard/projects/${projectId}/overview`)
    const overviewHeader = page.locator('[data-page-header="true"]')
    await overviewHeader.getByRole('button', { name: 'New post', exact: true }).tap()
    await expect(page).toHaveURL(/\/publications\/new(?:\?.*)?$/)
    await expect(page.getByRole('heading', { name: 'New post', exact: true })).toBeVisible()

    await page.goBack()
    await page.goto(`/dashboard/projects/${projectId}/queue`)
    const queueHeader = page.locator('[data-page-header="true"]')
    await queueHeader.getByRole('button', { name: 'New post', exact: true }).tap()
    await expect(page).toHaveURL(/\/publications\/new(?:\?.*)?$/)
    await expect(page.getByRole('heading', { name: 'New post', exact: true })).toBeVisible()

    // The way a phone reaches Queue is the drawer, and the header action must
    // answer the first tap after that arrival, not only a cold load (S1). The
    // action is also the Overview control: an anchor with button semantics, so
    // both pages present the same thing to a thumb and to assistive technology.
    await page.goto(`/dashboard/projects/${projectId}/overview`)
    await page.getByRole('button', { name: 'Show menu' }).tap()
    await openPlanningList(page)
    await expect(page).toHaveURL(new RegExp(`/projects/${projectId}/queue$`))
    const drawerArrivalAction = page
        .locator('[data-page-header="true"]')
        .getByRole('button', { name: 'New post', exact: true })
    await expect(drawerArrivalAction).toHaveAttribute('href', /\/publications\/new$/)
    await drawerArrivalAction.tap()
    await expect(page).toHaveURL(/\/publications\/new(?:\?.*)?$/)
    await expect(page.getByRole('heading', { name: 'New post', exact: true })).toBeVisible()
})

test('phone queue tabs keep the active tab in view with an edge fade', async ({ page }) => {
    test.setTimeout(120_000)
    const { projectId } = await setupProject(page)
    await page.setViewportSize({ width: 390, height: 844 })

    // Cold load on the last tab: the strip itself must bring it into view; a
    // person lands here from a link and must not hunt for the active tab.
    await page.goto(`/dashboard/projects/${projectId}/queue?filter=published`)
    const publishedTab = page.getByRole('tab', { name: /Published/ })
    await expect(publishedTab).toHaveAttribute('aria-selected', 'true')
    // Fully inside the strip itself, count included — ending flush with the
    // strip's edge (or clipped by it) does not count as in view.
    const geometry = await page.evaluate(() => {
        const tab = document.querySelector('[data-slot="tabs-trigger"][data-active]')
        const list = document.querySelector('[data-slot="tabs-list"][data-variant="line"]')
        if (tab === null || list === null) return null
        const tabRect = tab.getBoundingClientRect()
        const listRect = list.getBoundingClientRect()
        return { listRight: listRect.right, tabRight: tabRect.right }
    })
    expect(geometry).not.toBeNull()
    expect(geometry!.tabRight).toBeLessThanOrEqual(geometry!.listRight + 1)

    // More tabs sit beyond the edges, so the strip fades the hidden side
    // instead of cutting a label mid-word with no affordance.
    await expect
        .poll(async () =>
            page
                .locator('[data-slot="tabs-list"][data-variant="line"]')
                .first()
                .evaluate(element => getComputedStyle(element).maskImage)
        )
        .toContain('linear-gradient')

    // Every tab stays reachable by tapping after the strip scrolls: All is the
    // first tab, one tap away once the strip pans back.
    await publishedTab.tap()
    await expect(publishedTab).toHaveAttribute('aria-selected', 'true')
})

test('month picker year uses Arabic-Indic digits in Arabic', async ({ page }) => {
    test.setTimeout(120_000)
    const { projectId } = await setupProject(page)
    await page.setViewportSize({ width: 1280, height: 800 })
    await page.addInitScript(() => localStorage.setItem('PARAGLIDE_LOCALE', 'ar'))

    await page.goto(`/dashboard/projects/${projectId}/calendar`)
    await page.locator('#calendar-title').click()
    const yearInput = page.locator('input[inputmode="numeric"]')
    await expect(yearInput).toBeVisible()
    // Arabic-Indic digits (the ar grouping separator rides along: ٢٬٠٢٦); the
    // contract is that no Latin digit reaches the field.
    await expect(yearInput).not.toHaveValue(/[0-9]/)
    await expect.poll(async () => yearInput.inputValue()).toMatch(/^[\u0660-\u0669\u066c]+$/)
    const latinDigits = (await yearInput.inputValue())
        .replace(/[\u066c]/g, '')
        .replace(/[\u0660-\u0669]/g, character => String(character.codePointAt(0)! - 0x0660))
    expect(Number(latinDigits)).toBe(new Date().getFullYear())
})

test('week chip marks sit beside the title, never over its first letters', async ({ page }) => {
    test.setTimeout(120_000)
    const { projectId, dateKey } = await setupProject(page)
    await page.setViewportSize({ width: 1280, height: 800 })

    await page.goto(`/dashboard/projects/${projectId}/calendar?view=week&date=${dateKey}`)
    const title = page.locator('[data-calendar-entry-title="true"]').first()
    const marks = page.locator('[data-channel-marks="true"]').first()
    await expect(title).toBeVisible()
    await expect(marks).toBeVisible()
    // The marks row keeps its size beside the title: in LTR its right edge ends
    // where the title begins, so the title truncates at its end (ellipsis)
    // instead of losing its first letters under the marks (P2).
    const titleBox = await title.boundingBox()
    const marksBox = await marks.boundingBox()
    if (titleBox === null || marksBox === null) throw new Error('week chip is not laid out')
    const geometry = { marksRight: marksBox.x + marksBox.width, titleLeft: titleBox.x }
    expect(geometry.marksRight).toBeLessThanOrEqual(geometry.titleLeft + 1)
})

test('reschedule dialog names the selected posts and reconciles channel copies', async ({
    page,
}) => {
    test.setTimeout(120_000)
    const { projectId } = await setupProject(page)
    await page.setViewportSize({ width: 1280, height: 800 })

    await page.goto(`/dashboard/projects/${projectId}/queue`)
    await page.locator('[data-publication-selection-toggle="true"]').first().click()
    await expect(page.locator('[data-bulk-action-bar="true"]')).toContainText('1 post selected')
    await page.getByRole('button', { name: 'Reschedule', exact: true }).click()
    await expect(
        page.getByRole('heading', { name: 'Reschedule 1 post', exact: true })
    ).toBeVisible()
    await expect(page.getByText('2 channel publications move together')).toBeVisible()
    await page.keyboard.press('Escape')
})
