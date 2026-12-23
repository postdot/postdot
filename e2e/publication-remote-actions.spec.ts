import { randomUUID } from 'node:crypto'

import { expect, test } from '@playwright/test'

import { captureEvidenceScreenshot } from './support/evidence'
import { fulfillEditedJson } from './support/route'

// What the menu of a published channel answers beyond reading: open the remote post and
// confirm an edit, pin and unpin it, set or remove a reaction, and delete the remote post,
// each with a calm path when the connection no longer grants the action.

test.use({ timezoneId: 'UTC' })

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
    await page.reload()
    await menu.click()
    await expect(
        page.getByRole('menuitem', { name: /Reconnect this channel to enable the action/ })
    ).toBeDisabled()
    await captureEvidenceScreenshot(page, testInfo, 'platform-engagement-mobile.png', {
        animations: 'disabled',
    })
})

// Folded from publication-remote-removal.spec.ts.
/**
 * Deleting a published Mastodon post on the platform (GitHub #94). The platform is faked at the
 * API boundary: the editor reports the channel version as published, and the removal endpoint
 * returns multiple failure outcomes before confirming removal.
 */
test('deletes a published post on Mastodon after confirmation and shows the removed state', async ({
    page,
}, testInfo) => {
    await page.request.post('/api/auth/sign-up/email', {
        data: {
            name: 'Removal owner',
            email: `remote-removal-${randomUUID()}@postdot.local`,
            password: 'remote-removal-fixture-password',
        },
    })
    const { project } = await (
        await page.request.post('/api/projects', {
            data: { name: 'Platform cleanup', timeZone: 'UTC' },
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
    const publishedAt = Date.UTC(2026, 10, 30, 9, 0)
    const removedAt = Date.UTC(2026, 11, 2, 10, 30)

    let remoteRemoval: Record<string, unknown> | null = null
    // The editor refresh after removal includes the signed-in user in its query string.
    await page.route(
        url => url.pathname === `${publicationPath}/editor`,
        async route => {
            await fulfillEditedJson(route, body => {
                body.editor.publication = {
                    ...body.editor.publication,
                    state: 'published',
                    externalId: '100',
                    externalUrl: 'https://social.example/@community/100',
                    publishedAt,
                    remoteRemoval,
                }
            })
        }
    )
    const requests: unknown[] = []
    await page.route(`**${publicationPath}/remove-remote`, async route => {
        requests.push(route.request().postDataJSON())
        if (requests.length === 1) {
            await route.fulfill({
                status: 409,
                json: { error: { code: 'destination_changed', message: 'Raw server message' } },
            })
            return
        }
        if (requests.length === 2) {
            remoteRemoval = {
                state: 'failed',
                removedAt: null,
                removedBy: null,
                errorCode: 'authentication_required',
                errorMessage: 'The access token is invalid',
                requiresReconnect: true,
                requestedAt: Date.now(),
            }
            await route.fulfill({ json: { remoteRemoval, alreadyGone: false } })
            return
        }
        remoteRemoval = {
            state: 'ambiguous',
            removedAt: null,
            removedBy: null,
            errorMessage: null,
            requiresReconnect: false,
            requestedAt: Date.now(),
        }
        await route.fulfill({ json: { remoteRemoval, alreadyGone: false } })
    })
    await page.route(`**${publicationPath}/platform-review`, async route => {
        if (route.request().method() === 'GET') {
            await route.fulfill({
                json: {
                    actions:
                        remoteRemoval?.state === 'ambiguous'
                            ? [
                                  {
                                      action: 'remove',
                                      id: 'timeout',
                                      requestedActive: null,
                                      text: null,
                                  },
                              ]
                            : [],
                },
            })
            return
        }
        expect(route.request().postDataJSON()).toEqual({
            action: 'remove',
            attemptId: 'timeout',
            observed: 'done',
        })
        remoteRemoval = {
            state: 'removed',
            removedAt,
            removedBy: { id: 'actor', displayName: 'Removal owner' },
            errorMessage: null,
            requiresReconnect: false,
            requestedAt: Date.now(),
        }
        await route.fulfill({ json: { resolved: true } })
    })

    await page.goto(`/dashboard/projects/${project.id}/publications/${publicationId}`)
    const action = page.locator('[data-publication-action="remove-remote"]')
    // UX-774: deleting on the platform is in the channel's menu.
    const menu = page.locator('[data-channel-active] [data-publication-row-actions]')
    await menu.click()
    await expect(action).toHaveText('Delete on Mastodon')

    // The confirmation says what happens on the platform and in Postdot.
    await action.click()
    const dialog = page.locator('[data-publication-remote-removal-dialog="true"]')
    await expect(dialog.getByRole('heading', { name: 'Delete on Mastodon?' })).toBeVisible()
    await expect(dialog).toContainText('Mastodon community')
    await expect(dialog).toContainText(
        'The post published on Mastodon community will be deleted from Mastodon. This cannot be undone.'
    )
    await expect(dialog).toContainText('The post stays in Postdot and is not moved to the trash.')
    await expect(dialog).toContainText('federated deletion is not guaranteed')
    await expect(dialog).not.toContainText('instance')
    await captureEvidenceScreenshot(dialog, testInfo, 'remote-removal-confirmation.png', {
        animations: 'disabled',
    })

    const confirm = dialog.locator('[data-publication-remote-removal-confirm="true"]')
    await confirm.click()
    await expect(dialog.getByRole('alert')).toHaveText(
        'This channel is now connected to a different account. Postdot cannot delete the original post. Delete it directly on the platform.'
    )

    await confirm.click()
    await expect(dialog.getByRole('alert')).toContainText('Reconnect the channel to continue.')
    await dialog.getByRole('button', { name: 'Cancel', exact: true }).click()
    await expect(page.locator('[data-publication-remote-removal-failed="true"]')).toHaveText(
        'Reconnect the channel to continue.'
    )
    await menu.click()
    await action.click()

    // An unconfirmed removal stays visible and can be reviewed.
    await dialog.locator('[data-publication-remote-removal-confirm="true"]').click()
    await expect(dialog.getByRole('alert')).toContainText(
        'Check what happened on the platform, then record what you found.'
    )
    expect(requests).toEqual(Array.from({ length: 3 }, () => ({ expectedExternalId: '100' })))
    await dialog.getByRole('button', { name: 'Cancel', exact: true }).click()
    await expect(dialog).toBeHidden()
    await expect(page.locator('[data-publication-remote-removal-ambiguous="true"]')).toBeVisible()
    await page.locator('[data-publication-lifecycle="true"]').screenshot({
        path: testInfo.outputPath('remote-removal-ambiguous.png'),
        animations: 'disabled',
    })
    await page.getByRole('button', { name: 'Check on platform' }).click()
    const review = page.getByRole('dialog', { name: 'Record what happened' })
    await page.emulateMedia({ colorScheme: 'dark' })
    await page.setViewportSize({ width: 390, height: 844 })
    await review.getByRole('button', { name: 'Remove from platform' }).click()
    await captureEvidenceScreenshot(review, testInfo, 'platform-review-mobile.png', {
        animations: 'disabled',
    })
    await review.getByRole('button', { name: 'I checked: it happened' }).click()
    await expect(review).toBeHidden()
    await expect(page.locator('[data-publication-remote-removed="true"]')).toHaveText(
        /^Removed from Mastodon by Removal owner on /
    )
    await expect(action).toHaveCount(0)
    expect(requests).toHaveLength(3)

    await page.setViewportSize({ width: 390, height: 844 })
    expect(
        await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)
    ).toBe(true)
    await captureEvidenceScreenshot(page, testInfo, 'remote-removal-removed-mobile.png', {
        animations: 'disabled',
    })
})

test('explains why an older Telegram publication cannot be deleted before confirmation', async ({
    page,
}) => {
    await page.request.post('/api/auth/sign-up/email', {
        data: {
            name: 'Telegram removal owner',
            email: `telegram-removal-${randomUUID()}@postdot.local`,
            password: 'remote-removal-fixture-password',
        },
    })
    const { project } = await (
        await page.request.post('/api/projects', {
            data: { name: 'Telegram cleanup', timeZone: 'UTC' },
        })
    ).json()
    const { channel } = await (
        await page.request.post(`/api/projects/${project.id}/channels`, {
            data: { name: 'Telegram announcements', profile: 'telegram' },
        })
    ).json()
    const created = await page.request.post(`/api/projects/${project.id}/posts`, {
        data: {
            title: 'Launch album',
            sourceContent: { body: { format: 'plain_text', text: 'We launched.' }, media: [] },
            publications: [{ channelId: channel.id, deliveryMode: 'automatic' }],
        },
    })
    expect(created.status()).toBe(201)
    const publicationId = (await created.json()).publications[0].id
    const publicationPath = `/api/projects/${project.id}/publications/${publicationId}`
    const now = Date.now()
    const publishedAt = now - 48 * 60 * 60 * 1000 + 60_000
    await page.clock.install({ time: now })
    await page.route(`**${publicationPath}/editor`, async route => {
        await fulfillEditedJson(route, body => {
            body.editor.publication = {
                ...body.editor.publication,
                state: 'published',
                externalId: '-100456:7,8',
                publishedAt,
            }
        })
    })
    let requests = 0
    await page.route(`**${publicationPath}/remove-remote`, async route => {
        requests++
        await route.abort()
    })

    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto(`/dashboard/projects/${project.id}/publications/${publicationId}`)
    const action = page.locator('[data-publication-action="remove-remote"]')
    // UX-774: deleting on the platform is in the channel's menu.
    const menu = page.locator('[data-channel-active] [data-publication-row-actions]')
    await menu.click()
    await expect(action).toHaveAccessibleName('Delete on Telegram')
    await action.click()
    const dialog = page.getByRole('dialog')
    await expect(dialog).toContainText('Telegram lets bots delete messages only within 48 hours')
    await page.clock.fastForward(61_000)
    await expect(dialog.getByRole('button', { name: 'Delete on Telegram' })).toBeDisabled()
    await expect(dialog.getByRole('alert')).toContainText(
        'After that, delete the post in Telegram.'
    )
    await dialog.getByRole('button', { name: 'Cancel', exact: true }).click()
    await menu.click()
    await expect(action).toHaveAttribute('aria-disabled', 'true')
    await expect(action).toHaveAccessibleDescription(/available only within 48 hours/)
    expect(requests).toBe(0)
})

for (const provider of ['devto', 'instagram'] as const) {
    test(`shows the right removal controls for ${provider}`, async ({ page }) => {
        expect(
            (
                await page.request.post('/api/auth/sign-up/email', {
                    data: {
                        name: 'Removal operator',
                        email: `${provider}-removal-${randomUUID()}@postdot.local`,
                        password: 'remote-removal-fixture-password',
                    },
                })
            ).ok()
        ).toBe(true)
        const { project } = await (
            await page.request.post('/api/projects', {
                data: { name: 'Platform cleanup', timeZone: 'UTC' },
            })
        ).json()
        const { channel } = await (
            await page.request.post(`/api/projects/${project.id}/channels`, {
                data: { name: 'Announcements', profile: provider },
            })
        ).json()
        const created = await page.request.post(`/api/projects/${project.id}/posts`, {
            data: {
                title: 'Release notes',
                sourceContent: {
                    body: { format: 'plain_text', text: 'Release notes.' },
                    media: [],
                },
                publications: [{ channelId: channel.id, deliveryMode: 'automatic' }],
            },
        })
        expect(created.status()).toBe(201)
        const publicationId = (await created.json()).publications[0].id
        const path = `/api/projects/${project.id}/publications/${publicationId}`
        await page.route(
            url => url.pathname === `${path}/editor`,
            async route => {
                await fulfillEditedJson(route, body => {
                    body.editor.publication = {
                        ...body.editor.publication,
                        state: 'published',
                        externalId: '123',
                        publishedAt: Date.now(),
                    }
                })
            }
        )
        await page.route(`**/api/projects/${project.id}/publishers`, async route => {
            const account = 'announcements'
            await fulfillEditedJson(route, body => ({
                ...body,
                connections: [
                    {
                        id: 'synthetic-connection',
                        projectId: project.id,
                        channelId: channel.id,
                        providerId: provider,
                        kind: provider,
                        credentialId: 'synthetic-credential',
                        connectedByActorId: 'operator',
                        externalAccountId: '5678',
                        externalAccountName: account,
                        destination: { type: 'account', id: '5678', name: account },
                        state: 'active',
                        scopes:
                            provider === 'instagram'
                                ? ['instagram_business_basic', 'instagram_business_content_publish']
                                : [],
                        createdAt: Date.now(),
                        updatedAt: Date.now(),
                    },
                ],
            }))
        })

        await page.goto(`/dashboard/projects/${project.id}/publications/${publicationId}`)
        const action = page.locator('[data-publication-action="remove-remote"]')
        // UX-774: platform removal is in the channel's menu; a refusal shows disabled there.
        await page.locator('[data-channel-active] [data-publication-row-actions]').click()
        if (provider === 'instagram') {
            await expect(action).toHaveAttribute('aria-disabled', 'true')
            await expect(action).toHaveAccessibleDescription(
                /Instagram only allows post deletion through Facebook Login\./
            )
        } else {
            await expect(action).toHaveAccessibleName('Unpublish on DEV')
            await action.click()
            const dialog = page.getByRole('dialog')
            await expect(dialog.getByRole('heading', { name: 'Unpublish on DEV?' })).toBeVisible()
            await expect(dialog).toContainText('will become a draft on DEV')
            await expect(dialog).toContainText('announcements')
        }
    })
}
