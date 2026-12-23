import { expect, test, type Page } from '@playwright/test'

import en from '../apps/web/messages/en.json' with { type: 'json' }
import { authenticateAsAdmin, createAuthenticatedProject } from './support/session'
import { webhookProfile } from './support/webhook-profile'

const delivery = (page: Page) => page.locator('#publication-default-delivery')

test('a connected channel publishes by itself, in the composer and for any other client', async ({
    page,
}) => {
    await authenticateAsAdmin(page)
    const { projectId } = await createAuthenticatedProject(page)
    const api = `/api/projects/${projectId}`
    const addChannel = async (name: string, profile: unknown) => {
        const created = await page.request.post(`${api}/channels`, { data: { name, profile } })
        expect(created.status(), await created.text()).toBe(201)
        return ((await created.json()) as { channel: { id: string } }).channel.id
    }
    const board = await addChannel('Notice board', 'manual-message')
    const site = await addChannel('Site', webhookProfile)

    // No account yet: a person publishes, and the composer says so.
    await page.goto(`/dashboard/projects/${projectId}/publications/new`)
    await expect(page.locator('[data-new-publication-form]')).toHaveAttribute('aria-busy', 'false')
    await page.locator('[data-publication-schedule-disclosure] > summary').click()
    await expect(delivery(page)).toContainText(en.publication_new_manual_publication)

    const connected = await page.request.post(
        `${api}/channels/${site}/publisher/custom-http/connect`,
        {
            data: {
                endpointUrl: `http://127.0.0.1:${process.env.POSTDOT_E2E_RECEIVER_PORT}`,
                authentication: { kind: 'none' },
                secret: 'postdot-e2e-secret-0123456789abcdef',
            },
        }
    )
    expect(connected.ok(), await connected.text()).toBe(true)

    // Beside a channel published by hand, the connected one still leaves by itself.
    await page.reload()
    await page.locator(`[data-channel-available][data-channel-id="${site}"]`).click()
    await expect(page.locator('[data-publication-schedule-disclosure] > summary')).toContainText(
        en.composer_delivery_mixed_label.replace('{automatic}', '1').replace('{manual}', '1')
    )

    // Any client that leaves the choice out gets the same answer from the server.
    const post = await page.request.post(`${api}/posts`, {
        data: {
            sourceContent: { body: { format: 'plain_text', text: 'Open on Monday' }, media: [] },
            publications: [{ channelId: board }, { channelId: site }],
        },
    })
    expect(post.status(), await post.text()).toBe(201)
    const { publications } = (await post.json()) as {
        publications: { channelId: string; deliveryMode: string }[]
    }
    expect(
        Object.fromEntries(publications.map(item => [item.channelId, item.deliveryMode]))
    ).toEqual({ [board]: 'manual', [site]: 'automatic' })
})
