import { randomUUID } from 'node:crypto'

import { expect, test, type Page } from '@playwright/test'

import en from '../apps/web/messages/en.json' with { type: 'json' }
import { createAuthenticatedProject } from './support/session'

async function openComposer(page: Page, profiles: readonly (string | undefined)[]) {
    const { projectId } = await createAuthenticatedProject(page)
    const names: string[] = []
    for (const profile of profiles) {
        const name = `${profile ?? 'Board'} ${randomUUID().slice(0, 6)}`
        names.push(name)
        const created = await page.request.post(`/api/projects/${projectId}/channels`, {
            data: { name, ...(profile === undefined ? {} : { profile }) },
        })
        expect(created.status()).toBe(201)
    }
    await page.goto(`/dashboard/projects/${projectId}/publications/new`)
    await expect(page.locator('[data-new-publication-form]')).toHaveAttribute('aria-busy', 'false')
    return { projectId, names }
}

const text = (page: Page) =>
    page.getByRole('textbox', { name: en.publication_new_source_content, exact: true })
const allChannels = (page: Page) =>
    page.getByRole('button', { name: en.publication_new_common_tab, exact: true })

test('one channel is simply written for; a second one brings the shared text', async ({ page }) => {
    await openComposer(page, [undefined, undefined])
    await expect(page.locator('[data-channel-selected-button]')).toHaveAttribute(
        'aria-pressed',
        'true'
    )
    await expect(allChannels(page)).toHaveCount(0)
    await text(page).fill('Written once')

    await page.locator('[data-channel-available]').click()
    await expect(allChannels(page)).toHaveAttribute('aria-pressed', 'true')
    await expect(text(page)).toContainText('Written once')
})

test('publish now sends the post without a date, and only where something can be sent', async ({
    page,
}) => {
    const { projectId } = await openComposer(page, ['mastodon'])
    await text(page).fill('Straight away')
    const more = page.getByRole('button', { name: en.composer_more_actions_label, exact: true })
    const publishNow = page.getByRole('menuitem', {
        name: new RegExp(`^${en.composer_publish_now_label}`),
    })
    await more.click()
    await expect(
        page.getByRole('menuitem', { name: new RegExp(`^${en.publication_new_plan_button}`) })
    ).toBeVisible()
    // Published by hand: nothing would leave by itself.
    await expect(publishNow).toHaveCount(0)
    await page.keyboard.press('Escape')

    await page.locator('[data-publication-schedule-disclosure] > summary').click()
    await page.locator('#publication-default-delivery').click()
    await page
        .getByRole('option', { name: en.publication_new_automatic_publication, exact: true })
        .click()
    // Nothing can leave through a channel with no account, and the menu says why.
    await more.click()
    await expect(publishNow).toBeDisabled()
    await expect(publishNow).toContainText(en.publication_new_automatic_connection_required)
    await page.keyboard.press('Escape')

    // With an account, the real server takes the post: its clock says when now is.
    const channels = await page.request.get(`/api/projects/${projectId}/channels`)
    const [channel] = ((await channels.json()) as { channels: { id: string }[] }).channels
    await page.route(`**/api/projects/${projectId}/publishers`, async route => {
        const response = await route.fetch()
        const body = await response.json()
        await route.fulfill({
            response,
            json: {
                ...body,
                connections: [
                    {
                        id: 'synthetic-connection',
                        projectId,
                        channelId: channel!.id,
                        providerId: 'mastodon',
                        kind: 'mastodon',
                        credentialId: 'synthetic-credential',
                        connectedByActorId: 'operator',
                        externalAccountId: '1',
                        externalAccountName: 'desk',
                        destination: { type: 'account', id: '1', name: 'desk' },
                        state: 'active',
                        createdAt: Date.now(),
                        updatedAt: Date.now(),
                    },
                ],
            },
        })
    })
    await page.reload()
    await expect(text(page)).toContainText('Straight away')
    const created = page.waitForResponse(
        response =>
            response.url().endsWith(`/api/projects/${projectId}/posts`) &&
            response.request().method() === 'POST'
    )
    await more.click()
    await publishNow.click()
    const response = await created
    expect(response.status(), await response.text()).toBe(201)
    const { publications } = (await response.json()) as {
        publications: { deliveryMode: string; scheduledAt: number }[]
    }
    expect(publications[0]!.deliveryMode).toBe('automatic')
    expect(Math.abs(publications[0]!.scheduledAt - Date.now())).toBeLessThan(30_000)
})

test('a thread starts under the text, before it is too long, and is saved with the post', async ({
    page,
}) => {
    const { projectId } = await openComposer(page, ['mastodon'])
    const start = page.getByRole('button', { name: en.thread_add, exact: true })
    await expect(start).toHaveCount(0)
    await text(page).fill('First message')
    await start.click()
    const reply = page.locator(
        '[data-composer-thread] [contenteditable="true"], [data-composer-thread] textarea'
    )
    await reply.first().fill('Second message')
    const created = page.waitForResponse(
        response =>
            response.url().endsWith(`/api/projects/${projectId}/posts`) &&
            response.request().method() === 'POST'
    )
    await page.getByRole('button', { name: en.publication_new_create_draft, exact: true }).click()
    const body = (await created).request().postDataJSON() as {
        publications: { targetContent: Record<string, unknown> }[]
    }
    expect((await created).status()).toBe(201)
    expect(JSON.stringify(body.publications[0]!.targetContent)).toContain('First message')
    expect(body.publications[0]!.targetContent.thread).toEqual([{ text: 'Second message' }])
})

test('a lost answer does not make a second post', async ({ page }) => {
    const { projectId } = await openComposer(page, [undefined])
    await text(page).fill('Sent once')
    // The server does the work and the connection drops before the answer arrives.
    let lost = 0
    await page.route(`**/api/projects/${projectId}/posts`, async route => {
        if (lost > 0) return route.continue()
        lost++
        await route.fetch()
        await route.abort('connectionreset')
    })
    const save = page.getByRole('button', { name: en.publication_new_create_draft, exact: true })
    await save.click()
    await expect(page.getByRole('alert').first()).toBeVisible()
    await expect(text(page)).toContainText('Sent once')

    const again = page.waitForResponse(
        response =>
            response.url().endsWith(`/api/projects/${projectId}/posts`) &&
            response.request().method() === 'POST'
    )
    await save.click()
    expect((await again).status()).toBe(201)
    const response = await page.request.get(`/api/projects/${projectId}/publications`)
    const { publications } = (await response.json()) as { publications: unknown[] }
    expect(publications).toHaveLength(1)
})
