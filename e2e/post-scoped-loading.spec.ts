import { randomUUID } from 'node:crypto'

import { expect, test, type Page, type Request, type Response } from '@playwright/test'

import { composerText } from './support/post-editor'

test.use({ timezoneId: 'UTC' })

async function capturePublicationListResponses(
    page: Page,
    projectId: string,
    targetPostId: string,
    targetUrl: string,
    targetText: string
) {
    const pathname = `/api/projects/${projectId}/publications`
    const issuedRequests = new Set<Request>()
    const responses: Array<{ url: string; status: number; count: number }> = []
    const pending: Array<Promise<void>> = []
    const readErrors: unknown[] = []

    const onRequest = (request: Request) => {
        if (request.method() !== 'GET') return
        if (new URL(request.url()).pathname === pathname) {
            issuedRequests.add(request)
        }
    }

    const onResponse = (response: Response) => {
        if (!issuedRequests.has(response.request())) return
        const url = new URL(response.url())
        pending.push(
            (async () => {
                const parsed = (await response.json()) as { publications?: unknown[] }
                responses.push({
                    url: `${url.pathname}${url.search}`,
                    status: response.status(),
                    count: parsed.publications?.length ?? 0,
                })
            })().catch(error => {
                readErrors.push(error)
            })
        )
    }

    page.on('request', onRequest)
    page.on('response', onResponse)
    try {
        const firstListResponse = page.waitForResponse(
            response => issuedRequests.has(response.request()) && response.ok()
        )
        await page.goto(targetUrl)
        await firstListResponse
        await expect(composerText(page)).toHaveText(targetText)
        expect(issuedRequests.size).toBeGreaterThan(0)
        for (const request of issuedRequests) {
            const url = new URL(request.url())
            expect(url.searchParams.get('postId')).toBe(targetPostId)
            expect(url.searchParams.get('cursor')).toBeNull()
        }
        await Promise.all(pending)
        if (readErrors.length)
            throw new AggregateError(readErrors, 'Failed to read publication lists')
    } finally {
        page.off('request', onRequest)
        page.off('response', onResponse)
    }

    return responses
}

test('opening a post loads only its own publications instead of the project list', async ({
    page,
}) => {
    test.setTimeout(120_000)
    const suffix = randomUUID().slice(0, 8)
    await page.goto('/')
    const account = await page.request.post('/api/auth/sign-up/email', {
        data: {
            name: 'Morgan Lee',
            email: `morgan-${suffix}@postdot.local`,
            password: 'broadcast-password',
        },
    })
    expect(account.ok()).toBe(true)

    const created = await page.request.post('/api/projects', {
        data: { name: 'High volume editorial', timeZone: 'UTC' },
    })
    expect(created.ok()).toBe(true)
    const { project } = await created.json()
    const api = `/api/projects/${project.id}`

    const channelIds: string[] = []
    for (const name of ['Updates channel', 'Community notes']) {
        const response = await page.request.post(`${api}/channels`, {
            data: { name, profile: 'manual-message' },
        })
        expect(response.ok()).toBe(true)
        channelIds.push((await response.json()).channel.id)
    }

    const targetText = 'Target post body for scoped loading check.'
    const targetPostResponse = await page.request.post(`${api}/posts`, {
        data: {
            sourceContent: { body: { format: 'plain_text', text: targetText }, media: [] },
            publications: channelIds.map(channelId => ({
                channelId,
                deliveryMode: 'manual',
                targetContent: { body: targetText, media: [] },
            })),
        },
    })
    expect(targetPostResponse.ok()).toBe(true)
    const { post: targetPost, publications: targetPublications } = await targetPostResponse.json()

    // Seed 240 additional publications in batches so an unfiltered list requires multiple pages.
    for (let batch = 0; batch < 12; batch++) {
        await Promise.all(
            Array.from({ length: 20 }, (_, offset) => {
                const index = batch * 20 + offset + 1
                const body = `Background history post number ${index} in this project.`
                return page.request.post(`${api}/posts`, {
                    data: {
                        sourceContent: { body: { format: 'plain_text', text: body }, media: [] },
                        publications: [
                            {
                                channelId: channelIds[0],
                                deliveryMode: 'manual',
                                targetContent: { body, media: [] },
                            },
                        ],
                    },
                })
            })
        ).then(responses => {
            for (const response of responses) expect(response.ok()).toBe(true)
        })
    }

    const postListRequests = await capturePublicationListResponses(
        page,
        project.id,
        targetPost.id,
        `/dashboard/projects/${project.id}/posts/${targetPost.id}`,
        targetText
    )

    expect(postListRequests.length).toBeGreaterThan(0)
    for (const item of postListRequests) {
        const parsed = new URL(item.url, 'http://localhost')
        expect(item.status).toBe(200)
        expect(parsed.searchParams.get('postId')).toBe(targetPost.id)
        expect(parsed.searchParams.get('cursor')).toBeNull()
        expect(item.count).toBe(targetPublications.length)
    }

    // Unload the post page before starting the second capture so background refetches from
    // the previous document cannot be evicted mid-read during the direct route navigation.
    await page.goto('about:blank')

    // Verify opening the publication route directly also scopes its publication list request.
    const publicationListRequests = await capturePublicationListResponses(
        page,
        project.id,
        targetPost.id,
        `/dashboard/projects/${project.id}/publications/${targetPublications[0].id}`,
        targetText
    )

    expect(publicationListRequests.length).toBeGreaterThan(0)
    for (const item of publicationListRequests) {
        const parsed = new URL(item.url, 'http://localhost')
        expect(item.status).toBe(200)
        expect(parsed.searchParams.get('postId')).toBe(targetPost.id)
        expect(parsed.searchParams.get('cursor')).toBeNull()
        expect(item.count).toBe(targetPublications.length)
    }

    // Queue link from the post page remains functional.
    await page.getByRole('link', { name: 'Queue' }).first().click()
    await expect(page).toHaveURL(new RegExp(`/dashboard/projects/${project.id}/queue`))
})
