import { randomUUID } from 'node:crypto'

import { expect, test } from '@playwright/test'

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
        const actual = await route.fetch()
        const body = await actual.json()
        body.editor.publication = {
            ...body.editor.publication,
            state: 'published',
            externalId: '12345_67890',
            externalUrl: null,
            publishedAt: Date.now(),
        }
        await route.fulfill({ response: actual, json: body })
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
        const actual = await route.fetch()
        const body = await actual.json()
        body.editor.publication = {
            ...body.editor.publication,
            state: 'published',
            externalId: '54321',
            externalUrl: 'https://dev.to/author/engineering-write-up-54321',
            publishedAt: Date.now(),
        }
        await route.fulfill({ response: actual, json: body })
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
