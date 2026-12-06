import { randomUUID } from 'node:crypto'

import { expect, test } from '@playwright/test'

import { captureEvidenceScreenshot } from './support/evidence'
import { fulfillEditedJson } from './support/route'
test('opens a published channel for reading and confirms an edit from its menu', async ({
    page,
}, testInfo) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.request.post('/api/auth/sign-up/email', {
        data: {
            name: 'Publication editor',
            email: `remote-edit-${randomUUID()}@postdot.local`,
            password: 'remote-edit-fixture-password',
        },
    })
    const { project } = await (
        await page.request.post('/api/projects', {
            data: { name: 'Platform edits', timeZone: 'UTC' },
        })
    ).json()
    const { channel } = await (
        await page.request.post(`/api/projects/${project.id}/channels`, {
            data: { name: 'Mastodon community', profile: 'mastodon' },
        })
    ).json()
    const created = await page.request.post(`/api/projects/${project.id}/posts`, {
        data: {
            title: 'Launch note',
            sourceContent: {
                body: { format: 'plain_text', text: 'We launched today.' },
                media: [],
            },
            publications: [{ channelId: channel.id, deliveryMode: 'automatic' }],
        },
    })
    expect(created.status()).toBe(201)
    const publicationId = (await created.json()).publications[0].id
    const publicationPath = `/api/projects/${project.id}/publications/${publicationId}`
    let editedText: string | undefined
    await page.route(
        url => url.pathname === `${publicationPath}/editor`,
        async route => {
            await fulfillEditedJson(route, body => {
                body.editor.publication = {
                    ...body.editor.publication,
                    state: 'published',
                    externalId: '100',
                    externalUrl: 'https://social.example/@community/100',
                    publishedAt: Date.UTC(2026, 10, 30, 9, 0),
                }
                if (editedText) body.editor.remoteEditContent = { text: editedText }
            })
        }
    )
    const requests: unknown[] = []
    await page.route(`**${publicationPath}/edit-remote`, async route => {
        if (route.request().method() === 'GET') {
            await route.fulfill({
                json: {
                    fields: ['text'],
                    content: { text: 'We launched today.' },
                    externalId: '100',
                    revision: null,
                    notice: 'poll_votes',
                },
            })
            return
        }
        const body = route.request().postDataJSON()
        requests.push(body)
        editedText = body.content.text
        await route.fulfill({ json: { state: 'updated' } })
    })

    await page.goto(`/dashboard/projects/${project.id}/publications/${publicationId}`)
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await page.getByRole('button', { name: 'Channel actions' }).click()
    await page.getByRole('menuitem', { name: 'Edit on Mastodon' }).click()
    const dialog = page.getByRole('dialog', { name: 'Edit on Mastodon' })
    await expect(
        dialog.getByText('Changing a published poll’s options can reset its votes.', {
            exact: false,
        })
    ).toBeVisible()
    await expect(dialog.getByLabel('Body')).toHaveValue('We launched today.')
    await dialog.getByLabel('Body').fill('We launched on Monday.')
    await dialog.getByRole('button', { name: 'Review changes' }).click()
    await expect(dialog).toContainText(
        'Apply these changes to the published post on Mastodon for Mastodon community?'
    )
    await captureEvidenceScreenshot(dialog, testInfo, 'platform-edit-desktop.png', {
        animations: 'disabled',
    })
    await page.setViewportSize({ width: 390, height: 844 })
    await expect(dialog.getByRole('button', { name: 'Apply edit' })).toBeVisible()
    await captureEvidenceScreenshot(dialog, testInfo, 'platform-edit-mobile.png', {
        animations: 'disabled',
    })
    expect(requests).toEqual([])
    await dialog.getByRole('button', { name: 'Apply edit' }).click()
    await expect(dialog).toBeHidden()
    await expect(page.getByText('Post updated on Mastodon')).toBeVisible()
    expect(requests).toEqual([
        {
            requestId: expect.any(String),
            expectedExternalId: '100',
            expectedRevision: null,
            content: { text: 'We launched on Monday.' },
        },
    ])
    await expect(page.getByText('We launched on Monday.', { exact: true }).first()).toBeVisible()
    await page.unrouteAll({ behavior: 'wait' })
})
