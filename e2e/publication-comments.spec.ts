import { randomUUID } from 'node:crypto'

import { expect, test } from '@playwright/test'

import { frenchTranslation, openLanguageMenu } from './locale'
import { captureEvidenceScreenshot } from './support/evidence'
import { fulfillEditedJson } from './support/route'

// What a publication carries under the post: comments read on demand with a calm failure
// state, and the single first comment a person opts into while publishing.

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
