import { randomUUID } from 'node:crypto'

import { expect, test } from '@playwright/test'

import AxeBuilder from './support/accessibility'
import { openChannelOption } from './support/post-editor'

for (const profile of ['x', 'bluesky', 'mastodon']) {
    test(`authors, reorders and retains a ${profile} thread with per-message validation`, async ({
        page,
    }, info) => {
        await page.addInitScript(() => {
            localStorage.setItem('PARAGLIDE_LOCALE', 'en')
            localStorage.setItem('postdot-theme', 'dark')
        })
        expect(
            (
                await page.request.post('/api/auth/sign-up/email', {
                    data: {
                        name: 'Thread editor',
                        email: `thread-${randomUUID()}@example.test`,
                        password: 'thread-editor-password',
                    },
                })
            ).status()
        ).toBe(200)
        const { project } = await (
            await page.request.post('/api/projects', {
                data: { name: 'Thread authoring', timeZone: 'UTC' },
            })
        ).json()
        const { channel } = await (
            await page.request.post(`/api/projects/${project.id}/channels`, {
                data: { name: profile, profile },
            })
        ).json()
        const made = await page.request.post(`/api/projects/${project.id}/posts`, {
            data: {
                title: 'A complete thread',
                sourceContent: {
                    body: { text: 'The first message', format: 'plain_text' },
                    media: [],
                },
                publications: [{ channelId: channel.id, deliveryMode: 'manual' }],
            },
        })
        expect(made.status()).toBe(201)
        const publication = (await made.json()).publications[0]
        const base = `/api/projects/${project.id}/publications/${publication.id}`
        await page.setViewportSize({ width: 1440, height: 1000 })
        await page.goto(`/dashboard/projects/${project.id}/publications/${publication.id}`)
        // The thread continues the first message inside the writing card (GH #50).
        const thread = page.locator('[data-thread-editor]')
        await expect(thread).toBeVisible()
        await thread.getByRole('button', { name: 'Add to thread', exact: true }).click()
        if (profile === 'mastodon') {
            // The visibility chip opens its control; an unset value reads "Not set", never the
            // internal sentinel value.
            const visibility = await openChannelOption(page, '/visibility')
            await expect(visibility.getByRole('combobox', { name: 'Visibility' })).toHaveText(
                'Not set'
            )
            await visibility.getByRole('combobox', { name: 'Visibility' }).click()
            await page.getByRole('option', { name: 'Public', exact: true }).click()
            await page.keyboard.press('Escape')
            await expect(page.locator('[data-channel-option="/visibility"]')).toContainText(
                'Public'
            )
        }
        await expect(thread.getByLabel('Message 2', { exact: true })).toHaveAttribute(
            'aria-invalid',
            'true'
        )
        const overLimit =
            profile === 'x'
                ? '日'.repeat(141)
                : profile === 'bluesky'
                  ? 'é'.repeat(301)
                  : 'a'.repeat(501)
        await thread.getByLabel('Message 2', { exact: true }).fill(overLimit)
        await expect(thread.getByLabel('Message 2', { exact: true })).toHaveAttribute(
            'aria-invalid',
            'true'
        )
        await expect
            .poll(async () =>
                (
                    await (await page.request.get(`${base}/editor`)).json()
                ).editor.draft.validationIssues.some((issue: { path: string }) =>
                    issue.path.startsWith('/thread')
                )
            )
            .toBe(true)
        const invalid = (await (await page.request.get(`${base}/editor`)).json()).editor
        const selection = await page.request.post(`${base}/draft/promote`, {
            data: { expectedRevision: invalid.draft.revision },
        })
        expect(selection.status()).toBe(400)
        await thread.getByLabel('Message 2', { exact: true }).fill('The second message')
        await thread.getByRole('button', { name: 'Add to thread', exact: true }).click()
        await thread.getByLabel('Message 3', { exact: true }).fill('The third message')
        const preview = page.locator('[data-thread-preview]')
        await expect(preview).toContainText('The second message')
        await expect(preview).toContainText('The third message')
        await thread.getByRole('button', { name: 'Move message 3 up', exact: true }).focus()
        await page.keyboard.press('Enter')
        await expect(thread.getByLabel('Message 2', { exact: true })).toHaveValue(
            'The third message'
        )
        // UX-774: replies follow the first post as a connected conversation, unnumbered.
        await expect(preview.locator('[data-thread-message]').first()).toContainText(
            'The third message'
        )
        await expect(preview.locator('[data-thread-line]')).toHaveCount(2)
        await expect(preview).not.toContainText('Message 2')
        await expect
            .poll(
                async () =>
                    (await (await page.request.get(`${base}/editor`)).json()).editor.draft.content
                        .thread
            )
            .toEqual([{ text: 'The third message' }, { text: 'The second message' }])
        await expect(page.getByText(/^(Saved|Changes pending|Not applied yet)$/)).toBeVisible()
        await page.reload()
        await expect(thread.getByLabel('Message 2', { exact: true })).toHaveValue(
            'The third message'
        )
        await expect(thread.getByLabel('Message 3', { exact: true })).toHaveValue(
            'The second message'
        )
        await page.screenshot({
            path: info.outputPath(`${profile}-thread-desktop.png`),
            fullPage: true,
        })
        await page.setViewportSize({ width: 390, height: 844 })
        await thread.scrollIntoViewIfNeeded()
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
            true
        )
        expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
        await page.screenshot({
            path: info.outputPath(`${profile}-thread-mobile.png`),
            fullPage: true,
        })
        await thread.getByRole('button', { name: 'Remove message 2', exact: true }).click()
        await expect(thread.getByLabel('Message 2', { exact: true })).toHaveValue(
            'The second message'
        )
        await thread.getByRole('button', { name: 'Remove message 2', exact: true }).click()
        await expect(thread.getByRole('textbox')).toHaveCount(0)
        await expect(preview).toHaveCount(0)
        await expect
            .poll(
                async () =>
                    (await (await page.request.get(`${base}/editor`)).json()).editor.draft.content
                        .thread ?? null
            )
            .toBeNull()
    })
}
