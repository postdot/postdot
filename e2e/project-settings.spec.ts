import { randomUUID } from 'node:crypto'

import { expect, test } from '@playwright/test'

import en from '../apps/web/messages/en.json' with { type: 'json' }
import AxeBuilder from './support/accessibility'
import { createAuthenticatedProject } from './support/session'

// The settings a project owns: the scheduling time zone it starts with and the one it moves
// to later, focus that returns to Create project when the dialog closes with Escape, and a
// webhook that shows its signing secret once and keeps its delivery history.

test.use({ timezoneId: 'Europe/Berlin' })

test('sets project scheduling timezone on creation and updates it in project access settings', async ({
    page,
}) => {
    test.setTimeout(60_000)

    const suffix = randomUUID().slice(0, 8)
    const email = `e2e-tz-${suffix}@postdot.local`

    await page.goto('/setup')
    await expect(page).toHaveURL(/\/setup$/)
    await page.getByLabel('Name', { exact: true }).fill(`E2E TZ owner ${suffix}`)
    await page.getByLabel('Email', { exact: true }).fill(email)
    await page.getByLabel('Password', { exact: true }).fill('e2e-tz-password')
    await Promise.all([
        page.waitForResponse(
            response => response.url().includes('/api/auth/sign-up/email') && response.ok()
        ),
        page.getByRole('button', { name: 'Create account', exact: true }).click(),
    ])

    await page.goto('/dashboard?projectId=none')
    await expect(page).toHaveURL(/\/dashboard\?projectId=none$/)

    // 1. Project creation dialog defaults to browser timezone (Europe/Berlin).
    await page.getByRole('button', { name: en.nav_create_project, exact: true }).first().click()
    const onboardingDialog = page.getByRole('dialog')
    await expect(onboardingDialog).toBeVisible()
    await expect(
        onboardingDialog.getByRole('heading', { name: en.nav_new_project_title, exact: true })
    ).toBeVisible()
    const onboardingTimeZoneTrigger = onboardingDialog.getByRole('combobox', {
        name: en.project_timezone_label,
        exact: true,
    })
    await expect(onboardingTimeZoneTrigger).toContainText('Europe/Berlin')

    // Override the timezone during creation to America/New_York.
    await onboardingTimeZoneTrigger.click()
    const searchInput = page.getByRole('combobox', {
        name: en.project_timezone_search,
        exact: true,
    })
    await searchInput.fill('America/New_York')
    await page.getByRole('option', { name: 'America/New_York', exact: true }).click()
    await expect(onboardingTimeZoneTrigger).toContainText('America/New_York')

    const projectNameInput = onboardingDialog.getByRole('textbox', {
        name: en.nav_new_project,
        exact: true,
    })
    await expect(projectNameInput).toHaveAttribute('placeholder', en.nav_project_name)
    await projectNameInput.fill(`E2E TZ project ${suffix}`)
    await onboardingDialog.getByRole('button', { name: en.nav_add_project, exact: true }).click()
    await expect(page).toHaveURL(/\/dashboard\/projects\/[^/]+\/overview$/)

    const match = new URL(page.url()).pathname.match(/^\/dashboard\/projects\/([^/]+)/)
    if (match?.[1] === undefined) {
        throw new Error(`Expected a project route, received ${page.url()}`)
    }
    const projectId = match[1]

    // 2. Check Project configuration -> Access displays America/New_York and allows updating.
    await page.goto(`/dashboard/projects/${projectId}/settings`)
    await expect(
        page.getByRole('heading', { name: en.project_timezone_title, exact: true })
    ).toBeVisible()

    const settingsTimeZoneTrigger = page.getByRole('combobox', {
        name: en.project_timezone_label,
        exact: true,
    })
    await expect(settingsTimeZoneTrigger).toContainText('America/New_York')

    // Save appears only once the zone changed, in the fixed unsaved-changes bar.
    const saveButton = page
        .locator('[data-unsaved-changes-bar]')
        .getByRole('button', { name: en.common_save, exact: true })
    await expect(saveButton).toHaveCount(0)

    await settingsTimeZoneTrigger.click()
    await page
        .getByRole('combobox', { name: en.project_timezone_search, exact: true })
        .fill('Europe/Paris')
    await page.getByRole('option', { name: 'Europe/Paris', exact: true }).click()
    await expect(settingsTimeZoneTrigger).toContainText('Europe/Paris')
    await expect(saveButton).toBeInViewport()
    await expect(saveButton).toBeEnabled()

    await Promise.all([
        page.waitForResponse(
            response =>
                response.url().includes(`/api/projects/${projectId}`) &&
                response.request().method() === 'PATCH' &&
                response.ok()
        ),
        saveButton.click(),
    ])

    await expect(page.locator('[data-slot="toast"]')).toContainText(en.project_timezone_saved)
    await expect(saveButton).toHaveCount(0)

    // 3. Reload confirms persisted timezone.
    await page.reload()
    await expect(settingsTimeZoneTrigger).toContainText('Europe/Paris')
    await expect(saveButton).toHaveCount(0)
})

test('returns focus to Create project when the dialog closes with Escape', async ({ page }) => {
    const suffix = randomUUID().slice(0, 8)
    await page.goto('/')
    const signup = await page.request.post('/api/auth/sign-up/email', {
        headers: { origin: new URL(page.url()).origin },
        data: {
            name: 'Focus operator',
            email: `focus-${suffix}@postdot.local`,
            password: 'focus-test-password',
        },
    })
    expect(signup.ok()).toBe(true)

    await page.goto('/dashboard?projectId=none')
    const trigger = page.getByRole('button', { name: en.nav_create_project, exact: true }).first()
    await expect(trigger).toBeVisible()

    await trigger.focus()
    await expect(trigger).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(page.getByRole('dialog')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(trigger).toBeFocused()
})

// Folded from project-webhooks.spec.ts.
// UX-697 (SPEC-014): a project owner adds a webhook, sees its signing secret once, reads its
// deliveries and deletes it. The endpoint check resolves DNS, so the API is answered here.
test('adds a webhook, shows its secret once, lists deliveries and deletes it', async ({ page }) => {
    test.setTimeout(60_000)
    await page.addInitScript(() => localStorage.setItem('PARAGLIDE_LOCALE', 'en'))
    expect(
        (
            await page.request.post('/api/auth/sign-up/email', {
                data: {
                    name: 'Hook owner',
                    email: `hooks-${randomUUID()}@example.test`,
                    password: 'hook-owner-password',
                },
            })
        ).status()
    ).toBe(200)
    const { project } = (await (
        await page.request.post('/api/projects', { data: { name: 'Hooks', timeZone: 'UTC' } })
    ).json()) as { project: { id: string } }

    const webhook = {
        id: 'wh_1',
        projectId: project.id,
        url: 'https://automation.example.test/postdot',
        events: ['publication.due', 'publication.published'],
        state: 'active',
        pausedReason: null,
        cursorSequence: 0,
        secretVersion: 1,
        previousSecretExpiresAt: null,
        createdByActorId: 'actor',
        updatedByActorId: 'actor',
        createdAt: Date.now(),
        updatedAt: Date.now(),
    }
    let webhooks: (typeof webhook)[] = []
    let deliveries: {
        readonly id: string
        readonly projectId: string
        readonly subscriptionId: string
        readonly eventId: string
        readonly eventSequence: number | null
        readonly eventType: string
        readonly attemptNumber: number
        readonly status: string
        readonly responseStatus: number | null
        readonly durationMs: number | null
        readonly responseExcerpt: string | null
        readonly nextAttemptAt: number | null
        readonly createdAt: number
    }[] = []
    let created: unknown = null
    let testCalls = 0
    await page.route(`**/api/projects/${project.id}/webhooks`, async route => {
        if (route.request().method() === 'POST') {
            created = route.request().postDataJSON()
            webhooks = [webhook]
            return route.fulfill({ status: 201, json: { webhook, secret: 'whsec_once' } })
        }
        return route.fulfill({ json: { webhooks } })
    })
    await page.route(`**/api/projects/${project.id}/webhooks/wh_1/deliveries`, route =>
        route.fulfill({ json: { deliveries } })
    )
    await page.route(`**/api/projects/${project.id}/webhooks/wh_1/test`, async route => {
        if (route.request().method() !== 'POST') return route.continue()
        testCalls += 1
        const delivery =
            testCalls === 1
                ? {
                      id: 'del_test_1',
                      projectId: project.id,
                      subscriptionId: webhook.id,
                      eventId: 'evt_test_1',
                      eventSequence: null,
                      eventType: 'webhook.test',
                      attemptNumber: 1,
                      status: 'delivered',
                      responseStatus: 204,
                      durationMs: 42,
                      responseExcerpt: null,
                      nextAttemptAt: null,
                      createdAt: Date.now(),
                  }
                : {
                      id: 'del_test_2',
                      projectId: project.id,
                      subscriptionId: webhook.id,
                      eventId: 'evt_test_2',
                      eventSequence: null,
                      eventType: 'webhook.test',
                      attemptNumber: 1,
                      status: 'failed',
                      responseStatus: 502,
                      durationMs: 118,
                      responseExcerpt: 'Bad Gateway',
                      nextAttemptAt: null,
                      createdAt: Date.now(),
                  }
        deliveries = [delivery, ...deliveries]
        return route.fulfill({ json: { delivery } })
    })
    await page.route(`**/api/projects/${project.id}/webhooks/wh_1`, async route => {
        if (route.request().method() !== 'DELETE') return route.continue()
        webhooks = []
        return route.fulfill({ json: { deleted: true } })
    })

    await page.goto(`/dashboard/projects/${project.id}/settings`)
    const section = page.locator('section[aria-labelledby="project-webhooks"]')
    await expect(section).toContainText(en.webhooks_empty)
    await section.getByRole('button', { name: 'Add webhook', exact: true }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByLabel('Endpoint URL', { exact: true }).fill(webhook.url)
    // Manual work and outcomes are chosen by default; posts are opt-in.
    await expect(dialog.getByRole('checkbox', { name: 'Manual post due' })).toBeChecked()
    await expect(dialog.getByRole('checkbox', { name: 'Post created' })).not.toBeChecked()
    expect(
        (await new AxeBuilder({ page }).include('[role="dialog"]').analyze()).violations
    ).toEqual([])
    await dialog.getByRole('button', { name: 'Add', exact: true }).click()
    await expect.poll(() => created).toMatchObject({ url: webhook.url })

    const secret = page.getByRole('dialog', { name: 'Signing secret' })
    await expect(secret).toContainText('whsec_once')
    await expect(secret).toContainText(en.webhooks_secret_hint)
    // Shown once also across a back-forward-cache restore: the frozen
    // page must not bring the signing secret back.
    await page.evaluate(() =>
        window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }))
    )
    await expect(secret).toHaveCount(0)

    await expect(section).toContainText('automation.example.test/postdot')
    await expect(section).toContainText(/manual post due/i)
    await section.getByRole('button', { name: 'Deliveries', exact: true }).click()
    await expect(page.getByRole('dialog')).toContainText(/nothing sent/i)
    await page.keyboard.press('Escape')

    await section
        .getByRole('button', { name: 'Actions for automation.example.test/postdot' })
        .click()
    await page.getByRole('menuitem', { name: 'Send test event', exact: true }).click()
    await expect.poll(() => testCalls).toBe(1)
    await expect(page.getByText(/test event sent.*204/i)).toBeVisible()

    await section
        .getByRole('button', { name: 'Actions for automation.example.test/postdot' })
        .click()
    await page.getByRole('menuitem', { name: 'Send test event', exact: true }).click()
    await expect.poll(() => testCalls).toBe(2)
    await expect(page.getByText(/test event failed.*502/i)).toBeVisible()

    await section.getByRole('button', { name: 'Deliveries', exact: true }).click()
    const deliveriesDialog = page.getByRole('dialog', { name: 'Recent deliveries' })
    await expect(deliveriesDialog).toContainText(/bad gateway/i)
    await expect(deliveriesDialog).toContainText(/test event/i)
    await expect(deliveriesDialog).toContainText(/204/)
    await expect(deliveriesDialog).toContainText(/502/)
    await page.keyboard.press('Escape')

    await section
        .getByRole('button', { name: 'Actions for automation.example.test/postdot' })
        .click()
    await page.getByRole('menuitem', { name: 'Delete', exact: true }).click()
    await page
        .locator('[role="dialog"]:not([data-slot="toast"])')
        .getByRole('button', { name: 'Delete', exact: true })
        .click()
    await expect(section).toContainText(en.webhooks_empty)
})

test('renames a project in its settings, everywhere at once', async ({ page }) => {
    const { projectId } = await createAuthenticatedProject(page, { name: 'Working title' })
    await page.goto(`/dashboard/projects/${projectId}/settings`)
    const name = page.getByRole('textbox', { name: en.nav_new_project, exact: true })
    const save = page
        .locator('[data-unsaved-changes-bar]')
        .getByRole('button', { name: en.common_save, exact: true })
    await name.fill('   ')
    await expect(save).toBeDisabled()
    await name.fill('Harbour stories')
    await save.click()
    await expect(page.locator('[data-context-kind="project"]')).toContainText('Harbour stories')
    await expect(save).toHaveCount(0)
    await page.reload()
    await expect(name).toHaveValue('Harbour stories')
})
