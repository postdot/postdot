import { randomUUID } from 'node:crypto'

import { expect, test, type Page } from '@playwright/test'

import en from '../apps/web/messages/en.json' with { type: 'json' }
import AxeBuilder from './support/accessibility'

// GH #146: a channel published by hand keeps its platform's rules, preview and thread messages,
// and a generic one can take a platform without losing its text.
async function createAccountAndProject(page: Page) {
    expect(
        (
            await page.request.post('/api/auth/sign-up/email', {
                data: {
                    name: 'Hand publisher',
                    email: `manual-platform-${randomUUID()}@example.test`,
                    password: 'hand-publisher-password',
                },
            })
        ).status()
    ).toBe(200)
    const created = await page.request.post('/api/projects', { data: { name: 'Hand desk' } })
    expect(created.status()).toBe(201)
    return ((await created.json()) as { project: { id: string } }).project.id
}

const fill = (message: string, values: Record<string, string>) =>
    Object.entries(values).reduce(
        (text, [key, value]) => text.replaceAll(`{${key}}`, value),
        message
    )

test('creates an X channel published by hand and copies its thread message by message', async ({
    page,
    browserName,
}) => {
    test.setTimeout(90_000)
    const projectId = await createAccountAndProject(page)
    await page.goto(`/dashboard/projects/${projectId}/channels`)
    await page.getByRole('button', { name: en.channel_add, exact: true }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('radio', { name: en.channel_x_profile, exact: true }).click()
    await expect(dialog.getByText(en.channel_publishing, { exact: true })).toBeVisible()
    await dialog.getByRole('radio', { name: en.channel_publishing_by_hand, exact: true }).click()
    await expect(
        dialog.getByText(fill(en.channel_by_hand_platform_help, { platform: 'X' }))
    ).toBeVisible()
    await expect(dialog.getByText(en.channel_platform_setup_missing)).toHaveCount(0)
    await dialog.getByLabel(en.channel_name, { exact: true }).fill('X.com (@postdotapp) (manual)')
    await dialog.getByRole('button', { name: en.channel_create_button, exact: true }).click()
    await expect(dialog).toBeHidden()

    const row = page.locator('[id^="publisher-connection-"]').filter({
        hasText: 'X.com (@postdotapp) (manual)',
    })
    await expect(row).toContainText(fill(en.channel_platform_by_hand, { platform: 'X' }))
    await expect(row.locator('[data-channel-avatar]')).toHaveAttribute('data-channel-profile', 'x')
    await expect(row.getByRole('button', { name: /connect/i })).toHaveCount(0)

    const { channels } = (await (
        await page.request.get(`/api/projects/${projectId}/channels`)
    ).json()) as { channels: { id: string; executionMode: string; profileId: string }[] }
    const channel = channels.find(item => item.profileId === 'x')!
    expect(channel.executionMode).toBe('manual')

    const messages = ['First message', 'Second message', 'Third message']
    const post = await page.request.post(`/api/projects/${projectId}/posts`, {
        data: {
            sourceContent: { body: { format: 'plain_text', text: messages[0] }, media: [] },
            publications: [
                {
                    channelId: channel.id,
                    deliveryMode: 'manual',
                    targetContent: {
                        text: messages[0],
                        media: [],
                        thread: messages.slice(1).map(text => ({ text })),
                    },
                },
            ],
        },
    })
    expect(post.status()).toBe(201)
    const automatic = await page.request.post(`/api/projects/${projectId}/posts`, {
        data: {
            sourceContent: { body: { format: 'plain_text', text: 'Never automatic' }, media: [] },
            publications: [{ channelId: channel.id, deliveryMode: 'automatic' }],
        },
    })
    expect(automatic.ok()).toBe(false)
    const { publications } = (await post.json()) as { publications: { id: string }[] }

    if (browserName === 'chromium') {
        await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
    }
    await page.goto(`/dashboard/projects/${projectId}/publications/${publications[0]!.id}`)
    const preview = page.locator('[data-preview-platform="x"]')
    await expect(preview).toBeVisible()
    // X's actions, drawn with Postdot's own icons and no counts.
    for (const action of ['reply', 'repost', 'like', 'views', 'bookmark', 'share'])
        await expect(preview.locator(`[data-preview-action="${action}"]`)).toHaveCount(3)
    await expect(preview.locator('[data-thread-message]')).toHaveCount(2)
    for (const [index, text] of messages.entries()) {
        const copy = preview.getByRole('button', {
            name: fill(en.preview_copy_message, { number: String(index + 1) }),
            exact: true,
        })
        await copy.focus()
        await page.keyboard.press('Enter')
        if (browserName === 'chromium')
            expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(text)
    }
    const accessibility = await new AxeBuilder({ page })
        .include('[data-publication-draft-preview]')
        .analyze()
    expect(accessibility.violations).toEqual([])
})

test('gives a generic channel published by hand the rules of a platform', async ({ page }) => {
    test.setTimeout(90_000)
    const projectId = await createAccountAndProject(page)
    const created = await page.request.post(`/api/projects/${projectId}/channels`, {
        data: { name: 'X.com (@postdotapp) (manuel)' },
    })
    expect(created.status()).toBe(201)
    const channelId = ((await created.json()) as { channel: { id: string } }).channel.id
    const text = 'One post, every channel.'
    const post = await page.request.post(`/api/projects/${projectId}/posts`, {
        data: {
            sourceContent: { body: { format: 'plain_text', text }, media: [] },
            publications: [{ channelId, deliveryMode: 'manual' }],
        },
    })
    expect(post.status()).toBe(201)
    const { publications } = (await post.json()) as { publications: { id: string }[] }

    await page.goto(`/dashboard/projects/${projectId}/channels`)
    const row = page.locator(`#publisher-connection-${channelId}`)
    // Never initials cut from punctuation: a neutral mark until a platform is chosen.
    await expect(row.locator('[data-channel-avatar]')).toHaveAttribute(
        'data-channel-fallback',
        'neutral'
    )
    await row
        .getByRole('button', {
            name: fill(en.channel_manage, { channel: 'X.com (@postdotapp) (manuel)' }),
        })
        .click()
    await page.getByRole('menuitem', { name: en.channel_choose_platform, exact: true }).click()
    // The confirmation toast is a dialog too.
    const dialog = page.locator('[data-slot="dialog-content"]')
    await expect(dialog.getByText(en.channel_choose_platform_description)).toBeVisible()
    await dialog.getByRole('radio', { name: en.channel_x_profile, exact: true }).click()
    await dialog
        .getByRole('button', {
            name: fill(en.channel_choose_platform_confirm, { platform: 'X' }),
            exact: true,
        })
        .click()
    await expect(dialog).toBeHidden()
    await expect(
        page.getByText(
            fill(en.channel_choose_platform_done, {
                channel: 'X.com (@postdotapp) (manuel)',
                platform: 'X',
            })
        )
    ).toBeVisible()
    await expect(row).toContainText(fill(en.channel_platform_by_hand, { platform: 'X' }))
    await expect(row.locator('[data-channel-avatar]')).toHaveAttribute('data-channel-profile', 'x')

    const editor = (await (
        await page.request.get(
            `/api/projects/${projectId}/publications/${publications[0]!.id}/editor`
        )
    ).json()) as { editor: { draft: { content: unknown } } }
    expect(editor.editor.draft.content).toEqual({ text, media: [] })
    await page.goto(`/dashboard/projects/${projectId}/publications/${publications[0]!.id}`)
    await expect(page.locator('[data-preview-platform="x"]')).toContainText(text)
})
