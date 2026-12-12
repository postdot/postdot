import { randomUUID } from 'node:crypto'

import { expect, test } from '@playwright/test'

import en from '../apps/web/messages/en.json' with { type: 'json' }
import AxeBuilder from './support/accessibility'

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
    await expect(section).toContainText('Manual post due, Published')
    await section.getByRole('button', { name: 'Deliveries', exact: true }).click()
    await expect(page.getByRole('dialog')).toContainText('Nothing sent yet.')
    await page.keyboard.press('Escape')

    await section
        .getByRole('button', { name: 'Actions for automation.example.test/postdot' })
        .click()
    await page.getByRole('menuitem', { name: 'Send test event', exact: true }).click()
    await expect.poll(() => testCalls).toBe(1)
    await expect(page.getByText('Test event sent (HTTP 204)')).toBeVisible()

    await section
        .getByRole('button', { name: 'Actions for automation.example.test/postdot' })
        .click()
    await page.getByRole('menuitem', { name: 'Send test event', exact: true }).click()
    await expect.poll(() => testCalls).toBe(2)
    await expect(page.getByText('Test event failed (HTTP 502)')).toBeVisible()

    await section.getByRole('button', { name: 'Deliveries', exact: true }).click()
    const deliveriesDialog = page.getByRole('dialog', { name: 'Recent deliveries' })
    await expect(deliveriesDialog).toContainText('Bad Gateway')
    await expect(deliveriesDialog).toContainText('Test event')
    await expect(deliveriesDialog).toContainText('HTTP 204')
    await expect(deliveriesDialog).toContainText('HTTP 502')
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
