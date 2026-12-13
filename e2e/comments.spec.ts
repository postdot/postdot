import { randomUUID } from 'node:crypto'

import { expect, test, type Page } from '@playwright/test'

// What a published post's comments look like on each platform, including the platforms that
// cannot be read at all: the panel says why and offers no refresh.
import en from '../apps/web/messages/en.json' with { type: 'json' }
import { fulfillEditedJson } from './support/route'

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
