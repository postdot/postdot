import { randomUUID } from 'node:crypto'

import AxeBuilder from '@axe-core/playwright'
import { expect, test } from '@playwright/test'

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
    let created: unknown = null
    await page.route(`**/api/projects/${project.id}/webhooks`, async route => {
        if (route.request().method() === 'POST') {
            created = route.request().postDataJSON()
            webhooks = [webhook]
            return route.fulfill({ status: 201, json: { webhook, secret: 'whsec_once' } })
        }
        return route.fulfill({ json: { webhooks } })
    })
    await page.route(`**/api/projects/${project.id}/webhooks/wh_1/deliveries`, route =>
        route.fulfill({ json: { deliveries: [] } })
    )
    await page.route(`**/api/projects/${project.id}/webhooks/wh_1`, async route => {
        if (route.request().method() !== 'DELETE') return route.continue()
        webhooks = []
        return route.fulfill({ json: { deleted: true } })
    })

    await page.goto(`/dashboard/projects/${project.id}/settings`)
    const section = page.locator('section[aria-labelledby="project-webhooks"]')
    await expect(section).toContainText('No webhook yet.')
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
    await expect(secret.getByRole('textbox')).toHaveValue('whsec_once')
    await expect(secret).toContainText('Postdot will not show it again')
    await secret.getByRole('button', { name: 'Done', exact: true }).click()
    await expect(secret).toHaveCount(0)

    await expect(section).toContainText('automation.example.test/postdot')
    await expect(section).toContainText('Manual post due, Published')
    await section.getByRole('button', { name: 'Deliveries', exact: true }).click()
    await expect(page.getByRole('dialog')).toContainText('Nothing sent yet.')
    await page.keyboard.press('Escape')

    await section
        .getByRole('button', { name: 'Actions for automation.example.test/postdot' })
        .click()
    await page.getByRole('menuitem', { name: 'Delete', exact: true }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Delete', exact: true }).click()
    await expect(section).toContainText('No webhook yet.')
})
