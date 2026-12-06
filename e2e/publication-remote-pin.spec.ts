import { randomUUID } from 'node:crypto'

import { expect, test } from '@playwright/test'

import { captureEvidenceScreenshot } from './support/evidence'
import { fulfillEditedJson } from './support/route'
test('pins and unpins a published channel from its menu and explains missing access', async ({
    page,
}, testInfo) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.request.post('/api/auth/sign-up/email', {
        data: {
            name: 'Publication owner',
            email: `remote-pin-${randomUUID()}@postdot.local`,
            password: 'remote-pin-fixture-password',
        },
    })
    const { project } = await (
        await page.request.post('/api/projects', {
            data: { name: 'Platform pins', timeZone: 'UTC' },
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
            })
        }
    )
    let pinned = false
    let reason: string | null = null
    let revision: string | null = null
    const requests: unknown[] = []
    await page.route(
        url => url.pathname === `${publicationPath}/pin-remote`,
        async route => {
            if (route.request().method() === 'GET') {
                await route.fulfill({
                    json: { pinned, revision, reason, externalId: '100', replacesPrevious: false },
                })
                return
            }
            const body = route.request().postDataJSON()
            requests.push(body)
            pinned = body.pinned
            revision = pinned ? 'pinned-revision' : 'unpinned-revision'
            await route.fulfill({ json: { state: 'updated', pinned } })
        }
    )

    await page.goto(`/dashboard/projects/${project.id}/publications/${publicationId}`)
    const menu = page.getByRole('button', { name: 'Channel actions' })
    const indicator = page
        .locator('[data-post-channel-status]')
        .getByText('Pinned on Mastodon', { exact: true })
    await menu.click()
    const pin = page.getByRole('menuitem', { name: 'Pin on Mastodon', exact: true })
    await expect(pin).toBeEnabled()
    await pin.click()
    const pinDialog = page.getByRole('dialog', { name: 'Pin on Mastodon' })
    await expect(pinDialog).toContainText('Pin the published post on Mastodon community?')
    await captureEvidenceScreenshot(page, testInfo, 'platform-pin-desktop.png', {
        animations: 'disabled',
    })
    expect(requests).toEqual([])
    await pinDialog.getByRole('button', { name: 'Pin on Mastodon' }).click()
    await expect(pinDialog).toBeHidden()
    await expect(indicator).toBeVisible()

    await page.emulateMedia({ colorScheme: 'dark' })
    await page.setViewportSize({ width: 390, height: 844 })
    await menu.click()
    const unpin = page.getByRole('menuitem', { name: 'Unpin on Mastodon', exact: true })
    await expect(unpin).toBeEnabled()
    await unpin.click()
    const unpinDialog = page.getByRole('dialog', { name: 'Unpin on Mastodon' })
    await unpinDialog.getByRole('button', { name: 'Unpin on Mastodon' }).click()
    await expect(unpinDialog).toBeHidden()
    await expect(indicator).toBeHidden()
    expect(requests).toEqual([
        {
            requestId: expect.any(String),
            expectedExternalId: '100',
            expectedRevision: null,
            pinned: true,
        },
        {
            requestId: expect.any(String),
            expectedExternalId: '100',
            expectedRevision: 'pinned-revision',
            pinned: false,
        },
    ])

    reason = 'reconnect_required'
    await menu.click()
    const unavailable = page.getByRole('menuitem', {
        name: 'Pin on Mastodon Reconnect this channel to pin posts.',
    })
    await expect(unavailable).toBeDisabled()
    await captureEvidenceScreenshot(page, testInfo, 'platform-pin-mobile.png', {
        animations: 'disabled',
    })
})
