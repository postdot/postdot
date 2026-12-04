import { randomUUID } from 'node:crypto'

import { expect, test } from '@playwright/test'

test.use({ timezoneId: 'UTC' })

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
            try {
                const actual = await route.fetch()
                const body = await actual.json()
                body.editor.publication = {
                    ...body.editor.publication,
                    state: 'published',
                    externalId: '100',
                    externalUrl: 'https://social.example/@community/100',
                    publishedAt,
                    remoteRemoval,
                }
                await route.fulfill({ response: actual, json: body })
            } catch (error) {
                // A refetch or the end of the test can dispose the response mid-request.
                if (!/disposed|closed|ended/i.test(String(error))) throw error
            }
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
    await dialog.screenshot({
        path: testInfo.outputPath('remote-removal-confirmation.png'),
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
    await review.screenshot({
        path: testInfo.outputPath('platform-review-mobile.png'),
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
    await page.screenshot({
        path: testInfo.outputPath('remote-removal-removed-mobile.png'),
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
        const actual = await route.fetch()
        const body = await actual.json()
        body.editor.publication = {
            ...body.editor.publication,
            state: 'published',
            externalId: '-100456:7,8',
            publishedAt,
        }
        await route.fulfill({ response: actual, json: body })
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
                try {
                    const response = await route.fetch()
                    const body = await response.json()
                    body.editor.publication = {
                        ...body.editor.publication,
                        state: 'published',
                        externalId: '123',
                        publishedAt: Date.now(),
                    }
                    await route.fulfill({ response, json: body })
                } catch (error) {
                    // A refetch or the end of the test can dispose the response mid-request.
                    if (!/disposed|closed|ended/i.test(String(error))) throw error
                }
            }
        )
        await page.route(`**/api/projects/${project.id}/publishers`, async route => {
            const response = await route.fetch()
            const body = await response.json()
            const account = 'announcements'
            await route.fulfill({
                response,
                json: {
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
                                    ? [
                                          'instagram_business_basic',
                                          'instagram_business_content_publish',
                                      ]
                                    : [],
                            createdAt: Date.now(),
                            updatedAt: Date.now(),
                        },
                    ],
                },
            })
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
