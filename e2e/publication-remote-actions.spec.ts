import { randomUUID } from 'node:crypto'

import { expect, test } from '@playwright/test'

import { captureEvidenceScreenshot } from './support/evidence'
import { fulfillEditedJson } from './support/route'

// What the menu of a published channel answers beyond reading: open the remote post and
// confirm an edit, pin and unpin it, and set or remove a reaction, each with a calm path when
// the connection no longer grants the action.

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

// Folded from publication-remote-pin.spec.ts.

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

// Folded from publication-remote-engagement.spec.ts.

test('sets and removes a reaction from the published channel menu', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.request.post('/api/auth/sign-up/email', {
        data: {
            name: 'Publication owner',
            email: `remote-engagement-${randomUUID()}@postdot.local`,
            password: 'remote-engagement-fixture-password',
        },
    })
    const { project } = await (
        await page.request.post('/api/projects', {
            data: { name: 'Platform engagement', timeZone: 'UTC' },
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
    let active = false
    let reason: string | null = null
    let revision: string | null = null
    const requests: unknown[] = []
    await page.route(
        url => url.pathname === `${publicationPath}/engagement-remote`,
        async route => {
            if (route.request().method() === 'GET') {
                const action = new URL(route.request().url()).searchParams.get('action')
                await route.fulfill({
                    json: {
                        active,
                        revision,
                        reason: action === 'like' ? reason : 'unsupported',
                        externalId: '100',
                        canUndo: true,
                        metered: true,
                    },
                })
                return
            }
            const body = route.request().postDataJSON()
            requests.push(body)
            active = body.active
            revision = active ? 'liked' : 'unliked'
            await route.fulfill({ json: { state: 'updated', active } })
        }
    )
    let needsReview = true
    await page.route(
        url => url.pathname === `${publicationPath}/platform-review`,
        async route => {
            if (route.request().method() === 'GET') {
                await route.fulfill({
                    json: {
                        actions: needsReview
                            ? [{ action: 'like', id: 'timeout', requestedActive: true, text: null }]
                            : [],
                    },
                })
                return
            }
            expect(route.request().postDataJSON()).toEqual({
                action: 'like',
                attemptId: 'timeout',
                observed: 'not_done',
            })
            needsReview = false
            await route.fulfill({ json: { resolved: true } })
        }
    )
    await page.goto(`/dashboard/projects/${project.id}/publications/${publicationId}`)
    const uncertain = page.getByRole('button', { name: 'Check on platform' })
    await expect(uncertain).toBeVisible()
    await uncertain.click()
    const review = page.getByRole('dialog', { name: 'Record what happened' })
    await review.getByRole('button', { name: 'Like', exact: true }).click()
    await captureEvidenceScreenshot(review, testInfo, 'platform-review-desktop.png', {
        animations: 'disabled',
    })
    await expect(review.getByRole('link', { name: 'Open on platform' })).toHaveAttribute(
        'href',
        'https://social.example/@community/100'
    )
    await review.getByRole('button', { name: 'I checked: it did not happen' }).click()
    await expect(uncertain).toBeHidden()
    const menu = page.getByRole('button', { name: 'Channel actions' })
    for (const [label, expectedActive] of [
        ['Favourite on Mastodon', true],
        ['Remove favourite on Mastodon', false],
    ] as const) {
        await menu.click()
        const action = page.getByRole('menuitem', { name: label, exact: true })
        await expect(action).toBeEnabled()
        await action.click()
        const dialog = page.getByRole('dialog', { name: label })
        await expect(dialog).toContainText('Mastodon community')
        await expect(dialog).toContainText('The platform may charge for this request.')
        expect(requests).toHaveLength(expectedActive ? 0 : 1)
        await dialog.getByRole('button', { name: label }).click()
        await expect(dialog).toBeHidden()
        if (expectedActive) {
            await page.emulateMedia({ colorScheme: 'dark' })
            await page.setViewportSize({ width: 390, height: 844 })
        }
    }
    expect(requests).toEqual([
        {
            action: 'like',
            active: true,
            requestId: expect.any(String),
            expectedExternalId: '100',
            expectedRevision: null,
        },
        {
            action: 'like',
            active: false,
            requestId: expect.any(String),
            expectedExternalId: '100',
            expectedRevision: 'liked',
        },
    ])
    reason = 'reconnect_required'
    await menu.click()
    await expect(
        page.getByRole('menuitem', { name: /Reconnect this channel to enable the action/ })
    ).toBeDisabled()
    await captureEvidenceScreenshot(page, testInfo, 'platform-engagement-mobile.png', {
        animations: 'disabled',
    })
})
