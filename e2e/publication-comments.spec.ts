import { randomUUID } from 'node:crypto'

import { expect, test, type Page } from '@playwright/test'

import en from '../apps/web/messages/en.json' with { type: 'json' }
import { frenchTranslation, openLanguageMenu } from './locale'
import { captureEvidenceScreenshot } from './support/evidence'
import { fulfillEditedJson } from './support/route'

// What a published post carries under it and what each platform can actually read: comments
// on demand with a calm failure state, the single first comment a person opts into while
// publishing, and the places where a platform's scopes, rendering or settings say why a panel
// offers nothing instead of pretending to refresh.

for (const provider of ['bluesky', 'mastodon'] as const)
    test(`${provider}: reads comments on demand, retains a failed refresh, and offers no reply actions`, async ({
        page,
    }, testInfo) => {
        await page.request.post('/api/auth/sign-up/email', {
            data: {
                name: 'Comments operator',
                email: `comments-${randomUUID()}@postdot.local`,
                password: 'comments-fixture-password',
            },
        })
        const made = await page.request.post('/api/projects', {
            data: { name: 'Conversation review', timeZone: 'UTC' },
        })
        const { project } = await made.json()
        const channelResponse = await page.request.post(`/api/projects/${project.id}/channels`, {
            data: { name: `${provider} community`, profile: provider },
        })
        const { channel } = await channelResponse.json()
        const created = await page.request.post(`/api/projects/${project.id}/posts`, {
            data: {
                title: 'Community news',
                sourceContent: {
                    body: { format: 'plain_text', text: 'Original announcement' },
                    media: [],
                },
                publications: [{ channelId: channel.id, deliveryMode: 'manual' }],
            },
        })
        expect(created.status()).toBe(201)
        const publicationId = (await created.json()).publications[0].id
        const publicationPath = `/api/projects/${project.id}/publications/${publicationId}`
        const platform = provider === 'mastodon' ? 'Mastodon' : 'Bluesky'
        const uri =
            provider === 'mastodon'
                ? 'https://social.example/api/v1/statuses/100'
                : 'at://did:plc:community/app.bsky.feed.post/source'
        await page.route(`**${publicationPath}/editor`, async route => {
            await fulfillEditedJson(route, body => {
                body.editor.publication = {
                    ...body.editor.publication,
                    state: 'published',
                    externalId: provider === 'mastodon' ? '100' : uri,
                    externalUrl:
                        provider === 'mastodon' ? 'https://social.example/@owner/100' : null,
                    publishedAt: Date.now(),
                }
            })
        })
        let commentReads = 0
        let refreshes = 0
        let failRead = false
        let viewer = false
        let releaseRead = () => {}
        const held = new Promise<void>(resolve => {
            releaseRead = resolve
        })
        const snapshot = {
            fetchedAt: Date.now(),
            rootUri: uri,
            availability: 'available',
            truncated: true,
            comments: [
                {
                    id: 'reply-1',
                    parentUri: uri,
                    depth: 0,
                    availability: 'available',
                    authorDid: 'did:plc:reader',
                    authorHandle: 'reader.test',
                    text: 'Thank you! <script>Plain text</script> ' + 'x'.repeat(100),
                    createdAt: Date.now(),
                    externalUrl:
                        provider === 'mastodon'
                            ? 'https://social.example/web/statuses/101'
                            : 'https://bsky.app/profile/reader.test/post/reply',
                },
                {
                    id: 'reply-2',
                    parentUri: 'reply-1',
                    depth: 1,
                    availability: 'blocked',
                    authorDid: null,
                    authorHandle: null,
                    text: null,
                    createdAt: null,
                    externalUrl: null,
                },
            ],
        }
        let response: Record<string, unknown> = {
            publicationId,
            provider,
            snapshot: null,
            lastAttemptAt: null,
            lastError: null,
        }
        await page.route(`**${publicationPath}/comments**`, async route => {
            if (route.request().url().includes('/replies'))
                return route.fulfill({
                    json: { replies: [], nextBefore: null, canReply: false, accountName: null },
                })
            if (route.request().method() === 'GET') {
                commentReads++
                await held
                if (failRead)
                    return route.fulfill({
                        status: 503,
                        json: { error: { code: 'unavailable', message: 'Unavailable' } },
                    })
            } else {
                refreshes++
                response = {
                    ...response,
                    snapshot,
                    lastAttemptAt: Date.now(),
                    lastError: refreshes > 1 ? 'rate_limited' : null,
                }
            }
            await route.fulfill({ json: response })
        })
        await page.route(`**/api/projects/${project.id}/membership`, async route => {
            await fulfillEditedJson(route, body => {
                if (viewer) body.membership.role = 'viewer'
            })
        })
        await page.goto(`/dashboard/projects/${project.id}/publications/${publicationId}`)
        const panel = page.locator('details').filter({
            has: page.locator('summary').filter({
                hasText: new RegExp(`^(Comments|${frenchTranslation('comments_title')})$`),
            }),
        })
        await expect(panel).toBeVisible()
        expect(commentReads).toBe(0)
        await panel.locator('summary').click()
        await expect(panel.getByRole('status')).toBeVisible()
        releaseRead()
        await expect(panel.getByText('No saved comments yet.', { exact: true })).toBeVisible()
        await panel.getByRole('button', { name: 'Refresh comments', exact: true }).click()
        await expect(panel.getByText('@reader.test', { exact: true })).toBeVisible()
        await expect(panel.getByText('This reply is unavailable.', { exact: true })).toBeVisible()
        await expect(
            panel.getByText('The reading limit was reached. Other replies may be missing.', {
                exact: true,
            })
        ).toBeVisible()
        await expect(panel.getByRole('list')).toContainText('<script>Plain text</script>')
        await expect(panel.locator('script, img, textarea')).toHaveCount(0)
        await expect(
            panel.getByRole('link', { name: `Open on ${platform}`, exact: true })
        ).toHaveAttribute('href', snapshot.comments[0]!.externalUrl!)
        await panel.locator('summary').click()
        await expect(panel.getByRole('list')).toHaveCount(0)
        const readsBeforeReopen = commentReads
        await panel.locator('summary').click()
        await expect.poll(() => commentReads).toBeGreaterThan(readsBeforeReopen)
        expect(refreshes).toBe(1)
        await panel.getByRole('button', { name: 'Refresh comments', exact: true }).click()
        await expect(panel.getByRole('alert')).toHaveText(
            'Refresh failed. Previous replies are still displayed.'
        )
        await expect(panel.getByText('@reader.test', { exact: true })).toBeVisible()
        expect(refreshes).toBe(2)
        await page.setViewportSize({ width: 390, height: 844 })
        await openLanguageMenu(page)
        await page.getByRole('menuitem', { name: 'Français', exact: true }).click()
        await expect(panel.getByRole('alert')).toHaveText(
            frenchTranslation('comments_refresh_failed_saved')
        )
        const width = await panel.evaluate(element => ({
            scroll: element.scrollWidth,
            client: element.clientWidth,
        }))
        expect(width.scroll).toBeLessThanOrEqual(width.client)
        await captureEvidenceScreenshot(page, testInfo, `${provider}-comments-mobile-fr.png`, {
            fullPage: true,
            animations: 'disabled',
        })
        failRead = true
        await page.reload()
        const frenchPanel = page.locator('details').filter({
            has: page
                .locator('summary')
                .filter({ hasText: new RegExp(`^${frenchTranslation('comments_title')}$`) }),
        })
        await frenchPanel.locator('summary').click()
        await expect(
            frenchPanel.getByText(frenchTranslation('comments_read_failed'), { exact: true })
        ).toBeVisible()
        failRead = false
        await frenchPanel
            .getByRole('button', { name: frenchTranslation('common_retry'), exact: true })
            .click()
        await expect(frenchPanel.getByText('@reader.test', { exact: true })).toBeVisible()
        viewer = true
        await page.reload()
        await frenchPanel.locator('summary').click()
        await expect(frenchPanel.getByText('@reader.test', { exact: true })).toBeVisible()
        await expect(
            frenchPanel.getByRole('button', {
                name: frenchTranslation('comments_refresh'),
                exact: true,
            })
        ).toHaveCount(0)
    })

// Folded from publication-first-comment.spec.ts.

for (const provider of ['bluesky', 'mastodon'] as const) {
    test(`${provider}: explicitly enables one first comment, retains local edits across a concurrent change and cancels without publishing`, async ({
        page,
    }, info) => {
        await page.request.post('/api/auth/sign-up/email', {
            data: {
                name: 'First comment editor',
                email: `first-comment-${randomUUID()}@postdot.local`,
                password: 'first-comment-fixture-password',
            },
        })
        const { project } = await (
            await page.request.post('/api/projects', {
                data: { name: 'Prepared follow-up', timeZone: 'UTC' },
            })
        ).json()
        const { channel } = await (
            await page.request.post(`/api/projects/${project.id}/channels`, {
                data: { name: `${provider} community`, profile: provider },
            })
        ).json()
        const made = await page.request.post(`/api/projects/${project.id}/posts`, {
            data: {
                title: 'Community announcement',
                sourceContent: {
                    body: { format: 'plain_text', text: 'Our parent announcement.' },
                    media: [],
                },
                publications: [{ channelId: channel.id, deliveryMode: 'automatic' }],
            },
        })
        expect(made.status()).toBe(201)
        const publicationId = (await made.json()).publications[0].id
        const path = `/api/projects/${project.id}/publications/${publicationId}/first-comment`
        await page.goto(`/dashboard/projects/${project.id}/publications/${publicationId}`)
        const section = page
            .locator('details')
            .filter({
                has: page.locator('summary', {
                    hasText: new RegExp(
                        `First comment|${frenchTranslation('first_comment_title')}`
                    ),
                }),
            })
            .last()
        await section.locator(':scope > summary').click()
        const text = section.getByRole('textbox', { name: 'Comment text', exact: true })
        const initialText = provider === 'mastodon' ? 'a'.repeat(400) : 'The promised extra detail.'
        await text.fill(initialText)
        expect((await (await page.request.get(path)).json()).firstComment).toBeNull()
        await section.getByRole('combobox', { name: 'Send after', exact: true }).click()
        await page.getByRole('option', { name: '5 minutes', exact: true }).click()
        await section.getByRole('button', { name: 'Save and enable', exact: true }).click()
        await expect(section.getByText('First comment enabled.', { exact: true })).toBeVisible()
        const saved = await (await page.request.get(path)).json()
        expect(saved.firstComment).toMatchObject({
            text: initialText,
            delaySeconds: 300,
            state: 'waiting',
        })
        await page.reload()
        await expect(text).toHaveValue(initialText)
        await text.fill('My unsaved edit must survive.')
        await page.reload()
        await expect(text).toHaveValue('My unsaved edit must survive.')
        const refreshed = page.waitForResponse(
            response => response.url().endsWith(path) && response.request().method() === 'GET'
        )
        const concurrent = await page.request.put(path, {
            data: {
                text: 'Another editor saved this.',
                delaySeconds: 1800,
                expectedRevision: saved.firstComment.revision,
            },
        })
        expect(concurrent.status()).toBe(200)
        await refreshed
        await expect(text).toHaveValue('My unsaved edit must survive.')
        await expect(
            section.getByRole('combobox', { name: 'Send after', exact: true })
        ).toContainText('5 minutes')
        const conflict = page.waitForResponse(
            response =>
                response.url().endsWith(path) &&
                response.request().method() === 'PUT' &&
                response.status() === 409
        )
        await section.getByRole('button', { name: 'Save and enable', exact: true }).click()
        await conflict
        await expect(text).toHaveValue('My unsaved edit must survive.')
        await expect(section).toContainText('Another editor saved this.')
        await captureEvidenceScreenshot(section, info, 'first-comment-concurrent-desktop-en.png', {
            animations: 'disabled',
        })
        await page.setViewportSize({ width: 390, height: 844 })
        await openLanguageMenu(page)
        await page.getByRole('menuitem', { name: 'Français', exact: true }).click()
        await expect(
            section.getByRole('textbox', {
                name: frenchTranslation('first_comment_text_label'),
                exact: true,
            })
        ).toHaveValue('My unsaved edit must survive.')
        expect(
            await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)
        ).toBe(true)
        await captureEvidenceScreenshot(section, info, 'first-comment-concurrent-mobile-fr.png', {
            animations: 'disabled',
        })
        await section
            .getByRole('button', { name: frenchTranslation('first_comment_cancel'), exact: true })
            .click()
        await expect(
            section.getByText(frenchTranslation('first_comment_canceled'), { exact: true })
        ).toBeVisible()
        expect((await (await page.request.get(path)).json()).firstComment.state).toBe('cancelled')
        const editor = (
            await (await page.request.get(path.replace('/first-comment', '/editor'))).json()
        ).editor
        expect(editor.publication.state).toBe('draft')
        expect(editor.publication.externalId).toBeNull()
    })
}

// Folded from comments.spec.ts.
// What a published post's comments look like on each platform, including the platforms that
// cannot be read at all: the panel says why and offers no refresh.

test('Facebook Page degrades calmly to a reconnect notice when comment scopes are missing', async ({
    page,
}) => {
    await page.request.post('/api/auth/sign-up/email', {
        data: {
            name: 'Facebook comments operator',
            email: `fb-comments-${randomUUID()}@postdot.local`,
            password: 'comments-fixture-password',
        },
    })
    const made = await page.request.post('/api/projects', {
        data: { name: 'Facebook comments', timeZone: 'UTC' },
    })
    const { project } = await made.json()
    const channelResponse = await page.request.post(`/api/projects/${project.id}/channels`, {
        data: { name: 'Company Page', profile: 'facebook' },
    })
    const { channel } = await channelResponse.json()
    const created = await page.request.post(`/api/projects/${project.id}/posts`, {
        data: {
            title: 'Page launch',
            sourceContent: {
                body: { format: 'plain_text', text: 'Facebook announcement' },
                media: [],
            },
            publications: [{ channelId: channel.id, deliveryMode: 'manual' }],
        },
    })
    expect(created.status()).toBe(201)
    const { publications } = await created.json()
    const publicationId = publications[0].id
    const publicationPath = `/api/projects/${project.id}/publications/${publicationId}`

    await page.route(`**${publicationPath}/editor`, async route => {
        await fulfillEditedJson(route, body => {
            body.editor.publication = {
                ...body.editor.publication,
                state: 'published',
                externalId: '12345_67890',
                externalUrl: null,
                publishedAt: Date.now(),
            }
        })
    })
    await page.route(`**${publicationPath}/comments**`, async route => {
        if (route.request().url().includes('/replies')) {
            return route.fulfill({
                json: {
                    replies: [],
                    nextBefore: null,
                    canReply: false,
                    accountName: null,
                    provider: 'facebook',
                    textLimit: 8000,
                    instanceOrigin: null,
                },
            })
        }
        return route.fulfill({
            json: {
                publicationId,
                provider: 'facebook',
                snapshot: null,
                lastAttemptAt: null,
                lastError: null,
                reconnectRequired: true,
            },
        })
    })

    await page.goto(`/dashboard/projects/${project.id}/publications/${publicationId}`)
    const summary = page.getByText('Comments', { exact: true })
    await expect(summary).toBeVisible()
    await summary.click()

    await expect(page.getByText('Reconnect Facebook to see comments.')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Refresh comments' })).toHaveCount(0)
})

test('DEV.to renders read-only nested comments safely without calling replies or first-comment routes', async ({
    page,
}) => {
    await page.request.post('/api/auth/sign-up/email', {
        data: {
            name: 'DEV comments operator',
            email: `dev-comments-${randomUUID()}@postdot.local`,
            password: 'comments-fixture-password',
        },
    })
    const made = await page.request.post('/api/projects', {
        data: { name: 'DEV comments', timeZone: 'UTC' },
    })
    const { project } = await made.json()
    const channelResponse = await page.request.post(`/api/projects/${project.id}/channels`, {
        data: { name: 'DEV Blog', profile: 'devto' },
    })
    const { channel } = await channelResponse.json()
    const created = await page.request.post(`/api/projects/${project.id}/posts`, {
        data: {
            title: 'Engineering write-up',
            sourceContent: {
                headline: 'Engineering write-up',
                body: { format: 'markdown', text: 'Detailed post body' },
                media: [],
            },
            publications: [{ channelId: channel.id, deliveryMode: 'manual' }],
        },
    })
    expect(created.status()).toBe(201)
    const { publications } = await created.json()
    const publicationId = publications[0].id
    const publicationPath = `/api/projects/${project.id}/publications/${publicationId}`

    let replyRequests = 0
    let firstCommentRequests = 0

    await page.route(`**${publicationPath}/editor`, async route => {
        await fulfillEditedJson(route, body => {
            body.editor.publication = {
                ...body.editor.publication,
                state: 'published',
                externalId: '54321',
                externalUrl: 'https://dev.to/author/engineering-write-up-54321',
                publishedAt: Date.now(),
            }
        })
    })
    await page.route(`**${publicationPath}/first-comment**`, async route => {
        firstCommentRequests++
        return route.fulfill({ status: 404, json: { error: { code: 'not_found', message: 'No' } } })
    })
    await page.route(`**${publicationPath}/comments**`, async route => {
        if (route.request().url().includes('/replies')) {
            replyRequests++
            return route.fulfill({
                status: 404,
                json: { error: { code: 'not_found', message: 'No' } },
            })
        }
        return route.fulfill({
            json: {
                publicationId,
                provider: 'devto',
                snapshot: {
                    fetchedAt: Date.now(),
                    rootUri: '54321',
                    availability: 'available',
                    truncated: false,
                    comments: [
                        {
                            id: 'c1',
                            parentUri: null,
                            depth: 0,
                            availability: 'available',
                            authorDid: '42',
                            authorHandle: 'dev_reader',
                            text: 'Safe literal <script>alert(1)</script> text',
                            createdAt: Date.now(),
                            externalUrl: 'https://dev.to/dev_reader/comment/c1',
                        },
                        {
                            id: 'c2',
                            parentUri: 'c1',
                            depth: 1,
                            availability: 'available',
                            authorDid: '7',
                            authorHandle: 'author',
                            text: 'Nested reply on DEV',
                            createdAt: Date.now(),
                            externalUrl: 'https://dev.to/author/comment/c2',
                        },
                    ],
                },
                lastAttemptAt: Date.now(),
                lastError: null,
            },
        })
    })

    await page.goto(`/dashboard/projects/${project.id}/publications/${publicationId}`)
    const summary = page.getByText('Comments', { exact: true })
    await expect(summary).toBeVisible()
    await summary.click()

    await expect(page.getByText('Safe literal <script>alert(1)</script> text')).toBeVisible()
    await expect(page.getByText('Nested reply on DEV')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Reply' })).toHaveCount(0)
    expect(replyRequests).toBe(0)
    expect(firstCommentRequests).toBe(0)
})
async function publishedChannelVersion(
    page: Page,
    input: { provider: 'x' | 'linkedin'; externalId: string }
) {
    await page.request.post('/api/auth/sign-up/email', {
        data: {
            name: `${input.provider} comments operator`,
            email: `${input.provider}-comments-${randomUUID()}@postdot.local`,
            password: 'comments-fixture-password',
        },
    })
    const made = await page.request.post('/api/projects', {
        data: { name: `${input.provider} comments`, timeZone: 'UTC' },
    })
    const { project } = await made.json()
    const channelResponse = await page.request.post(`/api/projects/${project.id}/channels`, {
        data: { name: `${input.provider} channel`, profile: input.provider },
    })
    const { channel } = await channelResponse.json()
    const created = await page.request.post(`/api/projects/${project.id}/posts`, {
        data: {
            title: 'Launch',
            sourceContent: { body: { format: 'plain_text', text: 'Launch day' }, media: [] },
            publications: [{ channelId: channel.id, deliveryMode: 'manual' }],
        },
    })
    expect(created.status()).toBe(201)
    const { publications } = await created.json()
    const publicationId: string = publications[0].id
    const publicationPath = `/api/projects/${project.id}/publications/${publicationId}`
    await page.route(`**${publicationPath}/editor`, async route => {
        await fulfillEditedJson(route, body => {
            body.editor.publication = {
                ...body.editor.publication,
                state: 'published',
                externalId: input.externalId,
                externalUrl: null,
                publishedAt: Date.now(),
            }
        })
    })
    return { projectId: project.id as string, publicationId, publicationPath }
}

test('LinkedIn explains the Community Management setting and never refreshes while it is off', async ({
    page,
}) => {
    const { projectId, publicationId, publicationPath } = await publishedChannelVersion(page, {
        provider: 'linkedin',
        externalId: 'urn:li:share:123',
    })
    let refreshes = 0
    await page.route(`**${publicationPath}/comments**`, async route => {
        const url = route.request().url()
        if (url.includes('/replies'))
            return route.fulfill({
                json: {
                    replies: [],
                    nextBefore: null,
                    canReply: false,
                    accountName: null,
                    provider: 'linkedin',
                    textLimit: 1250,
                    instanceOrigin: null,
                },
            })
        if (url.includes('/refresh')) refreshes++
        return route.fulfill({
            json: {
                publicationId,
                provider: 'linkedin',
                snapshot: null,
                lastAttemptAt: null,
                lastError: null,
                applicationDisabled: true,
            },
        })
    })

    await page.goto(`/dashboard/projects/${projectId}/publications/${publicationId}`)
    await page.getByText(en.comments_title, { exact: true }).click()
    await expect(page.getByText(en.comments_linkedin_approval_required)).toBeVisible()
    await expect(page.getByRole('button', { name: en.comments_refresh })).toHaveCount(0)
    expect(refreshes).toBe(0)
})

test('X shows nested replies from the saved snapshot with a reply action on each', async ({
    page,
}) => {
    const { projectId, publicationId, publicationPath } = await publishedChannelVersion(page, {
        provider: 'x',
        externalId: '1800000000000000001',
    })
    await page.route(`**${publicationPath}/comments**`, async route => {
        if (route.request().url().includes('/replies'))
            return route.fulfill({
                json: {
                    replies: [],
                    nextBefore: null,
                    canReply: true,
                    accountName: 'postdot',
                    provider: 'x',
                    textLimit: 280,
                    instanceOrigin: null,
                },
            })
        return route.fulfill({
            json: {
                publicationId,
                provider: 'x',
                snapshot: {
                    fetchedAt: Date.now(),
                    rootUri: '1800000000000000001',
                    availability: 'available',
                    truncated: false,
                    comments: [
                        {
                            id: '1800000000000000002',
                            parentUri: '1800000000000000001',
                            depth: 0,
                            availability: 'available',
                            authorDid: '42',
                            authorHandle: 'reader',
                            text: 'Congratulations on the launch',
                            createdAt: Date.now(),
                            externalUrl: 'https://x.com/i/web/status/1800000000000000002',
                        },
                        {
                            id: '1800000000000000003',
                            parentUri: '1800000000000000002',
                            depth: 1,
                            availability: 'available',
                            authorDid: '43',
                            authorHandle: 'second_reader',
                            text: 'Agreed, well done',
                            createdAt: Date.now(),
                            externalUrl: 'https://x.com/i/web/status/1800000000000000003',
                        },
                    ],
                },
                lastAttemptAt: Date.now(),
                lastError: null,
            },
        })
    })

    await page.goto(`/dashboard/projects/${projectId}/publications/${publicationId}`)
    await page.getByText(en.comments_title, { exact: true }).click()
    await expect(page.getByText('Congratulations on the launch')).toBeVisible()
    await expect(page.getByText('Agreed, well done')).toBeVisible()
    await expect(page.getByText(en.comments_x_recent_window)).toBeVisible()
    await expect(page.getByRole('button', { name: en.replies_reply, exact: true })).toHaveCount(2)
})
