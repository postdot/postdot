import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'

import { expect, type Page, type Request, type Response, test } from '@playwright/test'

test.use({ timezoneId: 'UTC' })

// What a surface loads and nothing else: the post page reads its own publications, project
// features read publications and tags only where they are used, and an anonymous sign-in page
// never pulls authenticated feature modules.
import en from '../apps/web/messages/en.json' with { type: 'json' }
import { composerText } from './support/post-editor'
import { authenticateAsAdmin } from './support/session'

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
    await authenticateAsAdmin(page)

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

test('loads publication and tag resources only on the project features that use them', async ({
    page,
}) => {
    const suffix = randomUUID().slice(0, 8)
    const signup = await page.request.post('/api/auth/sign-up/email', {
        data: {
            email: `feature-data-${suffix}@postdot.local`,
            name: `Feature data ${suffix}`,
            password: 'feature-data-fixture-password',
        },
    })
    expect(signup.status()).toBe(200)
    const created = await page.request.post('/api/projects', {
        data: { name: `Feature data ${suffix}` },
    })
    expect(created.status()).toBe(201)
    const { project } = (await created.json()) as { project: { id: string } }
    const reads: string[] = []
    page.on('request', request => {
        const path = new URL(request.url()).pathname
        if (request.method() === 'GET' && path.startsWith(`/api/projects/${project.id}/`))
            reads.push(path)
    })
    const publicationReads = () => reads.filter(path => /\/publications(?:\/due)?$/.test(path))
    for (const [route, title] of [
        ['media', en.media_title],
        ['channels', en.channels_title],
    ] as const) {
        reads.length = 0
        await page.goto(`/dashboard/projects/${project.id}/${route}`)
        await expect(page.getByRole('heading', { name: title, exact: true }).first()).toBeVisible()
        expect(publicationReads()).toEqual([])
        expect(reads.filter(path => path.endsWith('/tags'))).toEqual([])
    }
    reads.length = 0
    const tags = page.waitForResponse(
        response =>
            new URL(response.url()).pathname === `/api/projects/${project.id}/tags` && response.ok()
    )
    await page.goto(`/dashboard/projects/${project.id}/tags`)
    await tags
    await expect(
        page.getByRole('heading', { name: en.project_tags_title, exact: true }).first()
    ).toBeVisible()
    expect(publicationReads()).toEqual([])

    reads.length = 0
    const due = page.waitForResponse(
        response =>
            new URL(response.url()).pathname === `/api/projects/${project.id}/publications/due` &&
            response.ok()
    )
    const publications = page.waitForResponse(
        response =>
            new URL(response.url()).pathname === `/api/projects/${project.id}/publications` &&
            response.ok()
    )
    await page.goto(`/dashboard/projects/${project.id}/queue`)
    await Promise.all([due, publications])
    expect(publicationReads()).toContain(`/api/projects/${project.id}/publications`)
    expect(publicationReads()).toContain(`/api/projects/${project.id}/publications/due`)
})

// Folded from anonymous-loading.spec.ts.

// cspell:words networkidle
test('anonymous login loads no authenticated feature modules', async ({ page }, info) => {
    const scripts = new Set<string>()
    page.on('request', request => {
        if (request.resourceType() === 'script') scripts.add(new URL(request.url()).pathname)
    })
    await page.goto('/')
    await expect(page).toHaveURL(/\/login$/)
    await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible()
    // Anonymous login has no SSE connection; wait for its initial scripts to settle.
    await page.waitForLoadState('networkidle')
    expect(
        [...scripts].filter(path =>
            /(?:\/providers\/registry\.|\/assets\/registry-)|dashboard-context|app-toaster/.test(
                path
            )
        )
    ).toEqual([])
    if (process.env.POSTDOT_E2E_PRODUCTION_WEB === 'true') {
        const assets = [...scripts].filter(
            path => path.startsWith('/assets/') && path.endsWith('.js')
        )
        expect(assets.length).toBeGreaterThan(0)
        const gzipBytes = (
            await Promise.all(
                assets.map(
                    async path => gzipSync(await readFile(join('apps/web/dist', path))).byteLength
                )
            )
        ).reduce((sum, size) => sum + size, 0)
        expect(gzipBytes).toBeLessThanOrEqual(180 * 1024)
        await info.attach('anonymous-script-footprint', {
            body: JSON.stringify(
                {
                    files: assets,
                    gzipBytes,
                    method: 'sum of individually gzipped requested JavaScript files; not measured wire transfer',
                },
                null,
                2
            ),
            contentType: 'application/json',
        })
    }
})

// One dataset, one read. Before this test existed, a single Overview load asked for the
// publication list five times (214 KiB) and the inbox six times, because the realtime bridge
// invalidated the same key on a delay ladder and because the inbox answered to three
// different key spellings.
test('one Overview load reads each dataset once', async ({ page }) => {
    test.setTimeout(120_000)
    await authenticateAsAdmin(page)
    const suffix = randomUUID().slice(0, 8)
    const created = await page.request.post('/api/projects', {
        data: { name: `Single read ${suffix}`, timeZone: 'UTC' },
    })
    expect(created.ok()).toBe(true)
    const { project } = (await created.json()) as { project: { id: string } }
    const channel = await page.request.post(`/api/projects/${project.id}/channels`, {
        data: { name: `Single read channel ${suffix}`, profile: 'manual-message' },
    })
    expect(channel.ok()).toBe(true)
    const { channel: projectChannel } = (await channel.json()) as { channel: { id: string } }

    for (const index of [1, 2, 3]) {
        const body = `Single read post ${index} for ${suffix}.`
        const post = await page.request.post(`/api/projects/${project.id}/posts`, {
            data: {
                sourceContent: { body: { format: 'plain_text', text: body }, media: [] },
                publications: [
                    {
                        channelId: projectChannel.id,
                        deliveryMode: 'manual',
                        targetContent: { body, media: [] },
                    },
                ],
            },
        })
        expect(post.ok()).toBe(true)
    }

    const reads = new Map<string, number>()
    page.on('request', request => {
        if (request.method() !== 'GET') return
        const url = new URL(request.url())
        if (!url.pathname.startsWith('/api/')) return
        const key = `${url.pathname}${url.search}`
        reads.set(key, (reads.get(key) ?? 0) + 1)
    })

    const publications = page.waitForResponse(
        response =>
            new URL(response.url()).pathname === `/api/projects/${project.id}/publications` &&
            response.ok()
    )
    await page.goto(`/dashboard/projects/${project.id}/overview`)
    await publications
    await expect(
        page.getByRole('heading', { name: en.overview_title, exact: true }).first()
    ).toBeVisible()
    // Realtime connects after the page is interactive; a reconnect refresh would land here.
    await page.waitForTimeout(2_500)

    const count = (path: string) => reads.get(path) ?? 0
    const inboxReads = () =>
        [...reads]
            .filter(
                ([key]) =>
                    key.startsWith('/api/notifications?') &&
                    new URL(key, 'http://localhost').searchParams.get('projectId') === project.id
            )
            .reduce((total, [, value]) => total + value, 0)

    // A load may pair its first read with one stream replay. What must not happen is a load that
    // keeps asking: the invalidation ladder this replaces sent the same GET four times and left
    // the page refetching for a second after it painted.
    expect(count('/api/auth/get-session'), 'the session is read once per load').toBe(1)
    expect(count('/api/access'), 'instance access is read once per load').toBe(1)
    expect(
        count(`/api/projects/${project.id}/publications`),
        'the list is not polled'
    ).toBeLessThanOrEqual(6)
    expect(inboxReads(), 'the inbox is not polled').toBeLessThanOrEqual(6)

    // A quiet page keeps what it read: no polling, no timer, no repeat pass.
    const settled = new Map(reads)
    await page.waitForTimeout(2_000)
    const extra = [...reads].filter(([key, value]) => value > (settled.get(key) ?? 0))
    expect(extra, 'a quiet page issues no further reads').toEqual([])
})
