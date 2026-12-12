import { randomUUID } from 'node:crypto'

import { expect, test, type Page } from '@playwright/test'

import { createAuthenticatedProject } from './support/session'
test('keeps failed publication feedback on its originating navigation entry', async ({ page }) => {
    const suffix = randomUUID().slice(0, 8)
    await createAccountAndProject(page, suffix)
    await page.getByRole('link', { name: 'Channels', exact: true }).click()
    await createChannel(page, `Feedback test ${suffix}`)
    await page.getByRole('link', { name: 'New post', exact: true }).click()
    await page.getByRole('button', { name: 'Save as draft', exact: true }).click()
    const message = page.getByText('Add content or at least one media attachment.', { exact: true })
    await expect(message).toBeVisible()
    await page.getByRole('link', { name: 'Channels', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'Channels', exact: true })).toBeVisible()
    await expect(message).toHaveCount(0)
    await page.getByRole('link', { name: 'New post', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'New post', exact: true })).toBeVisible()
    await expect(message).toHaveCount(0)
})

test('resolves an interrupted composition before a new one can replace it', async ({ page }) => {
    const suffix = randomUUID().slice(0, 8)
    await createAccountAndProject(page, suffix)
    await page.getByRole('link', { name: 'Channels', exact: true }).click()
    await createChannel(page, `Recovery destination ${suffix}`)
    await page.getByRole('link', { name: 'New post', exact: true }).click()

    const editor = page.getByRole('textbox', { name: 'Content', exact: true })
    const original = `Previous composition ${suffix}`
    const firstSave = page.waitForResponse(
        response =>
            response.url().includes('/publication-composer-draft') &&
            response.request().method() === 'PUT' &&
            response.ok()
    )
    await editor.fill(original)
    await firstSave
    await page.reload()

    // ADR-103 §6: the draft comes back without a question, with a way to start over.
    const restored = page.locator('[data-new-publication-restored="true"]')
    await expect(restored).toBeVisible()
    await expect(restored).toHaveAttribute('role', 'status')
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(editor).toHaveText(original)
    await page.setViewportSize({ width: 390, height: 844 })

    const secondSave = page.waitForResponse(
        response =>
            response.url().includes('/publication-composer-draft') &&
            response.request().method() === 'PUT' &&
            response.ok()
    )
    await editor.fill(`Current composition ${suffix}`)
    await secondSave
    await page.reload()
    await expect(editor).toHaveText(`Current composition ${suffix}`)
    await restored.getByRole('button', { name: 'Start over', exact: true }).click()
    await expect(restored).toHaveCount(0)
    await expect(editor).toHaveText('')
})

test('offers local recovery when composition autosave is unavailable', async ({ page }) => {
    const suffix = randomUUID().slice(0, 8)
    await createAccountAndProject(page, suffix)
    await page.getByRole('link', { name: 'Channels', exact: true }).click()
    await createChannel(page, `Local recovery ${suffix}`)
    await page.route('**/api/projects/*/publication-composer-draft', async route => {
        if (route.request().method() !== 'PUT') return route.continue()
        await route.fulfill({
            status: 503,
            contentType: 'application/json',
            body: JSON.stringify({ error: { code: 'unavailable', message: 'Unavailable' } }),
        })
    })
    await page.getByRole('link', { name: 'New post', exact: true }).click()
    const editor = page.getByRole('textbox', { name: 'Content', exact: true })
    const text = `Locally saved composition ${suffix}`
    await editor.fill(text)
    await expect
        .poll(() =>
            page.evaluate(() =>
                Object.values(localStorage).some(value =>
                    value.includes('Locally saved composition')
                )
            )
        )
        .toBe(true)
    await page.reload()
    await expect(page.locator('[data-new-publication-restored="true"]')).toBeVisible()
    await expect(editor).toHaveText(text)
})

test('keeps narrow new-publication flow and queue usable with long channel names', async ({
    page,
}) => {
    test.setTimeout(45_000)

    const suffix = randomUUID().slice(0, 8)
    const firstChannelName = `E2E-121 long destination alpha ${suffix} for a publishing workspace`
    const secondChannelName = `E2E-121 long destination beta ${suffix} for a publishing workspace`

    await createAccountAndProject(page, suffix)

    await page.getByRole('link', { name: 'Channels', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'Channels', exact: true })).toBeVisible()
    await createChannel(page, firstChannelName)
    await createChannel(page, secondChannelName)

    await page.getByRole('link', { name: 'New post', exact: true }).click()
    await expect(page).toHaveURL(/\/dashboard\/projects\/[^/]+\/publications\/new(?:\?.*)?$/)
    await expect(page.getByRole('link', { name: 'New post', exact: true })).toHaveAttribute(
        'aria-current',
        'page'
    )

    await page.setViewportSize({ width: 390, height: 844 })

    const firstDestination = page.getByRole('button', { name: firstChannelName, exact: true })
    const secondDestination = page.getByRole('button', { name: secondChannelName, exact: true })
    await expect(firstDestination).toBeVisible()
    await expect(secondDestination).toHaveCount(0)
    const availableDestination = page.getByRole('button', {
        name: `Add ${secondChannelName}`,
        exact: true,
    })
    await expect(availableDestination).toBeVisible()
    await expect(page.locator('[data-header-context="true"]')).toBeVisible()
    await expect(page.getByRole('combobox', { name: 'Select workspace' })).toBeVisible()
    await expect(page.getByRole('combobox', { name: 'Select project' })).toBeVisible()
    await page.getByRole('combobox', { name: 'Select workspace' }).click()
    await expect(page.getByRole('combobox', { name: 'Find a workspace…' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Create workspace' })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('combobox', { name: 'Find a workspace…' })).toBeHidden()
    await page.getByRole('combobox', { name: 'Select project' }).click()
    await expect(page.getByRole('combobox', { name: 'Find a project…' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Create project' })).toBeVisible()
    await expect(page.getByRole('link', { name: 'Project settings' })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('combobox', { name: 'Find a project…' })).toBeHidden()
    await page.setViewportSize({ width: 320, height: 700 })
    await expect(page.getByRole('combobox', { name: 'Select project' })).toBeVisible()
    await page.getByRole('combobox', { name: 'Select project' }).click()
    await page.getByRole('link', { name: 'Project settings' }).click()
    await expect(page.getByRole('combobox', { name: 'Find a project…' })).toBeHidden()
    await expect(page.locator('[data-header-context="true"]')).toBeVisible()
    await expect(page).toHaveURL(/\/dashboard\/projects\/[^/]+\/settings$/)
    await page.goto(page.url().replace(/\/settings$/, '/overview'))
    await page.getByRole('button', { name: 'New post', exact: true }).click()
    await page.setViewportSize({ width: 390, height: 844 })

    await expect(page.locator('[data-new-publication-workspace="true"]')).toBeVisible()
    await expectNoHorizontalOverflow(page)
    const scheduleDetails = page.locator('[data-publication-schedule-disclosure="true"]')
    await expect(scheduleDetails.locator('> summary')).toBeVisible()
    await expect(scheduleDetails).toContainText(/publish by hand/i)

    await availableDestination.focus()
    await availableDestination.press('Enter')
    await expect(secondDestination).toBeVisible()
    await expect(secondDestination).toBeFocused()
    await expect(availableDestination).toHaveCount(0)

    const removeSecondDestination = page.getByRole('button', {
        name: `Remove ${secondChannelName}`,
        exact: true,
    })
    await secondDestination.click()
    await removeSecondDestination.focus()
    await removeSecondDestination.press('Enter')
    await expect(availableDestination).toBeVisible()
    await expect(availableDestination).toBeFocused()
    await availableDestination.press('Enter')
    await expect(secondDestination).toBeVisible()

    await page.getByRole('button', { name: 'All channels', exact: true }).click()
    const preview = page.locator('[data-publication-draft-preview="true"]')
    await expect(preview).toBeVisible()
    await expect(preview).toContainText(firstChannelName)
    await expect(page.getByRole('button', { name: 'All channels', exact: true })).toHaveAttribute(
        'aria-pressed',
        'true'
    )

    // The manual destination declares an optional headline, so the composer
    // keeps the destination title control and labels it optional.
    await expect(page.getByLabel('Optional title', { exact: true })).toBeVisible()
    await expect(page.getByLabel('Required title', { exact: true })).toHaveCount(0)
    const sharedContent = 'E2E-121 narrow new publication content'
    await page.getByLabel('Content', { exact: true }).fill(sharedContent)
    await expect(preview).toContainText(sharedContent)
    await expect(preview).toContainText(firstChannelName)

    await secondDestination.click()
    const targetOverride = page.getByRole('textbox', {
        name: 'Channel content',
        exact: true,
    })
    const overrideContent = 'E2E-121 second-channel adaptation'
    await targetOverride.fill(overrideContent)
    await page.waitForResponse(
        response =>
            response.url().includes('/publication-composer-draft') &&
            response.request().method() === 'PUT' &&
            response.ok()
    )
    await expect(preview).toContainText(overrideContent)
    await expect(preview).toContainText(secondChannelName)

    // "New post" is a sidebar destination without a return control (ADR-103 §2).
    await page.goto(page.url().replace(/\/publications\/new(?:\?.*)?$/, '/overview'))
    await expect(page).toHaveURL(/\/dashboard\/projects\/[^/]+\/overview$/)
    await page.getByRole('button', { name: 'New post', exact: true }).click()
    await expect(page).toHaveURL(/\/dashboard\/projects\/[^/]+\/publications\/new(?:\?.*)?$/)
    await expect(secondDestination).toHaveAttribute('aria-pressed', 'true')
    await expect(preview).toContainText(overrideContent)

    await firstDestination.click()
    await expect(preview).toContainText(firstChannelName)
    await expect(preview).toContainText(sharedContent)

    await scheduleDetails.locator('> summary').click()
    await page.locator('#publication-default-schedule').click()
    const scheduleTime = page.locator('#publication-default-schedule-time')
    await scheduleTime.fill('23:59')
    await scheduleTime.press('Tab')

    const createResponse = await Promise.all([
        page.waitForResponse(
            response => response.url().includes('/posts') && response.request().method() === 'POST',
            { timeout: 10_000 }
        ),
        page.getByRole('button', { name: /^Schedule on 2 channels(?:\s*(?:Ctrl|⌘)↵)?$/ }).click(),
    ]).then(([response]) => response)
    expect(createResponse.status(), await createResponse.text()).toBe(201)
    const created = await createResponse.json()
    await expect(page).toHaveURL(new RegExp(`/posts/${created.post.id}$`))
    await expect(
        page.getByRole('heading', { level: 1, name: sharedContent, exact: true })
    ).toBeVisible()
    const destinations = page.getByRole('region', { name: 'Channels', exact: true })
    await expect(destinations.locator('a[data-publication-edit-link]')).toHaveCount(2)
    expect(
        created.publications.every((item: { state: string }) => item.state === 'scheduled')
    ).toBe(true)

    await page.getByRole('button', { name: 'Show menu', exact: true }).click()
    await page.getByRole('link', { name: 'Queue', exact: true }).click()
    await expect(page).toHaveURL(/\/dashboard\/projects\/[^/]+\/queue$/)
    // Navigation from the drawer closes it (onboarding-13/PUB-12 fix).
    await expect(page.locator('[data-slot="sidebar"][data-mobile="true"]')).toBeHidden()
    const publicationLinks = page.locator('a[data-publication-edit-link="true"]')
    await expect(publicationLinks).toHaveCount(2)
    // UX-774: one agenda row per post; its channels are marks linking to each version.
    await expect(page.locator('[data-publication-selection-card]').first()).toContainText(
        'E2E-121 narrow new publication content'
    )

    await page.setViewportSize({ width: 768, height: 900 })
})

async function createChannel(page: Page, name: string): Promise<void> {
    await expect(page.getByRole('heading', { name: 'Channels', exact: true })).toBeVisible()
    const addChannelButton = page.getByRole('button', { name: 'Add channel', exact: true })
    await expect(addChannelButton).toBeEnabled()
    await addChannelButton.click()
    const dialog = page.getByRole('dialog')
    await expect(dialog).toBeVisible()
    await dialog.getByRole('radio', { name: 'Other (publish by hand)', exact: true }).click()
    await dialog.getByLabel('Channel name').fill(name)
    // Content configuration remains available as an optional step.
    await dialog.getByRole('button', { name: 'Content rules', exact: true }).click()
    await expect(dialog.getByRole('heading', { name: 'Content rules', exact: true })).toBeVisible()
    await dialog.getByRole('button', { name: 'Create channel', exact: true }).click()
    await expect(page.getByRole('paragraph').filter({ hasText: name }).first()).toBeVisible()
}

async function createAccountAndProject(page: Page, suffix: string): Promise<void> {
    await createAuthenticatedProject(page, {
        name: `E2E-121 project ${suffix}`,
        navigateToOverview: true,
    })
}
async function expectNoHorizontalOverflow(page: Page) {
    const layout = await page.evaluate(() => ({
        clientWidth: document.documentElement.clientWidth,
        scrollWidth: document.documentElement.scrollWidth,
    }))
    expect(layout.scrollWidth).toBeLessThanOrEqual(layout.clientWidth)
}
