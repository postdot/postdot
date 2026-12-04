import { randomUUID } from 'node:crypto'

import { expect, test, type Page } from '@playwright/test'

import en from '../apps/web/messages/en.json' with { type: 'json' }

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
        const actual = await route.fetch()
        const body = await actual.json()
        body.editor.publication = {
            ...body.editor.publication,
            state: 'published',
            externalId: input.externalId,
            externalUrl: null,
            publishedAt: Date.now(),
        }
        await route.fulfill({ response: actual, json: body })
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
