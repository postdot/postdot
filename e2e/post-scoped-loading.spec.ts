import { randomUUID } from 'node:crypto'

import { expect, test } from '@playwright/test'

import { composerText } from './support/post-editor'

test.use({ timezoneId: 'UTC' })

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

    const listRequests: Array<{ url: string; bytes: number; count: number }> = []
    page.on('response', async response => {
        const url = new URL(response.url())
        if (
            response.request().method() === 'GET' &&
            url.pathname === `/api/projects/${project.id}/publications`
        ) {
            const text = await response.text().catch(() => '')
            let count = 0
            try {
                const parsed = JSON.parse(text) as { publications?: unknown[] }
                count = parsed.publications?.length ?? 0
            } catch {
                count = 0
            }
            listRequests.push({
                url: `${url.pathname}${url.search}`,
                bytes: Buffer.byteLength(text, 'utf8'),
                count,
            })
        }
    })

    await page.goto(`/dashboard/projects/${project.id}/posts/${targetPost.id}`)
    await expect(composerText(page)).toHaveText(targetText)

    expect(listRequests.length).toBeGreaterThan(0)
    for (const item of listRequests) {
        const parsed = new URL(item.url, 'http://localhost')
        expect(parsed.searchParams.get('postId')).toBe(targetPost.id)
        expect(parsed.searchParams.get('cursor')).toBeNull()
        expect(item.count).toBe(targetPublications.length)
    }

    // Verify opening the publication route directly also scopes its publication list request.
    listRequests.length = 0
    await page.goto(
        `/dashboard/projects/${project.id}/publications/${targetPublications[0].id}`
    )
    await expect(composerText(page)).toHaveText(targetText)
    expect(listRequests.length).toBeGreaterThan(0)
    for (const item of listRequests) {
        const parsed = new URL(item.url, 'http://localhost')
        expect(parsed.searchParams.get('postId')).toBe(targetPost.id)
        expect(parsed.searchParams.get('cursor')).toBeNull()
        expect(item.count).toBe(targetPublications.length)
    }

    // Queue link from the post page remains functional.
    await page.getByRole('link', { name: 'Queue' }).first().click()
    await expect(page).toHaveURL(new RegExp(`/dashboard/projects/${project.id}/queue`))
})
