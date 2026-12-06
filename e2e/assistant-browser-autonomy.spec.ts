import { randomUUID } from 'node:crypto'

import { expect, test, type Page } from '@playwright/test'

import en from '../apps/web/messages/en.json' with { type: 'json' }
import AxeBuilder from './support/accessibility'
import { fulfillEditedJson } from './support/route'

async function signUpAdmin(page: Page) {
    await page.goto('/')
    const response = await page.request.post('/api/auth/sign-up/email', {
        headers: { origin: new URL(page.url()).origin },
        data: {
            name: 'Browser autonomy admin',
            email: `browser-autonomy-${randomUUID()}@postdot.local`,
            password: 'browser-autonomy-password',
        },
    })
    expect(response.status()).toBe(200)
}

test('Channel Assistant instruction dialog defaults to confirm mode and discloses allowed domains in autonomous mode', async ({
    page,
}) => {
    await signUpAdmin(page)
    const origin = new URL(page.url()).origin

    const createdProject = await page.request.post('/api/projects', {
        headers: { origin },
        data: { name: `Autonomy Project ${randomUUID().slice(0, 6)}`, timeZone: 'UTC' },
    })
    expect(createdProject.status()).toBe(201)
    const { project } = (await createdProject.json()) as { project: { id: string } }

    const createdChannel = await page.request.post(`/api/projects/${project.id}/channels`, {
        headers: { origin },
        data: { name: 'Indie Blog', executionMode: 'manual' },
    })
    expect(createdChannel.status()).toBe(201)

    const enableLabs = await page.request.put('/api/settings/labs', {
        headers: { origin },
        data: { features: [{ id: 'assistant-browser', enabled: true }] },
    })
    expect(enableLabs.status()).toBe(200)

    try {
        await page.route(
            url => url.pathname === '/api/assistant',
            async route => {
                await fulfillEditedJson(route, () => ({
                    enabled: true,
                    browserEnabled: true,
                    hasConversation: false,
                    defaultConnectionId: 'fixture',
                    defaultModel: 'gpt-fixture',
                    connections: [
                        {
                            id: 'fixture',
                            label: 'Fixture',
                            provider: 'openai',
                            models: [{ id: 'gpt-fixture', label: 'Fixture' }],
                        },
                    ],
                    models: [{ id: 'gpt-fixture', label: 'Fixture' }],
                }))
            }
        )
        await page.goto(`/dashboard/projects/${project.id}/channels`)
        const manageChannel = page.getByRole('button', { name: 'Manage Indie Blog' })
        await expect(manageChannel).toBeVisible()

        await manageChannel.click()
        await page.getByRole('menuitem', { name: en.assistant_due_action }).click()

        const dialog = page.getByRole('dialog')
        await expect(dialog).toBeVisible()

        // Default mode is "Confirm before publishing" and Allowed domains is hidden.
        const confirmOption = dialog.getByRole('radio', {
            name: new RegExp(en.assistant_due_autonomy_confirm),
        })
        const autonomousOption = dialog.getByRole('radio', {
            name: new RegExp(en.assistant_due_autonomy_autonomous),
        })
        await expect(confirmOption).toHaveAttribute('aria-checked', 'true')
        await expect(autonomousOption).toHaveAttribute('aria-checked', 'false')
        await expect(dialog.getByLabel(en.assistant_due_allowed_domains)).toHaveCount(0)

        // Switching to "Publish autonomously" progressively discloses Allowed domains.
        await autonomousOption.click()
        await expect(autonomousOption).toHaveAttribute('aria-checked', 'true')
        const domainsField = dialog.getByLabel(en.assistant_due_allowed_domains)
        await expect(domainsField).toBeVisible()

        // Accessibility audit on the open dialog.
        const axe = await new AxeBuilder({ page }).include('[role="dialog"]').analyze()
        expect(axe.violations).toEqual([])

        // Fill instruction, session, and allowed domains, then save.
        await dialog.getByLabel(en.assistant_due_action).fill('Publish on Indie Blog')
        await dialog.getByLabel(en.assistant_browser_session).fill('indie-blog')
        await domainsField.fill('blog.example.com\ncms.example.com')
        await dialog.getByRole('button', { name: en.common_save }).click()
        await expect(dialog).toBeHidden()

        // Re-open the dialog and confirm saved autonomy mode and domains persisted.
        await manageChannel.click()
        await page.getByRole('menuitem', { name: en.assistant_due_action }).click()
        await expect(dialog).toBeVisible()
        await expect(
            dialog.getByRole('radio', {
                name: new RegExp(en.assistant_due_autonomy_autonomous),
            })
        ).toHaveAttribute('aria-checked', 'true')
        await expect(dialog.getByLabel(en.assistant_due_allowed_domains)).toHaveValue(
            'blog.example.com\ncms.example.com'
        )
    } finally {
        await page.unrouteAll({ behavior: 'ignoreErrors' })
        await page.request
            .put('/api/settings/labs', {
                headers: { origin },
                data: { features: [{ id: 'assistant-browser', enabled: false }] },
            })
            .catch(() => {})
    }
})
