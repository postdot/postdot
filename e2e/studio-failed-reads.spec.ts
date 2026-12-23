import { randomUUID } from 'node:crypto'

import { expect, test, type Page, type Route } from '@playwright/test'

import en from '../apps/web/messages/en.json' with { type: 'json' }
import { createAuthenticatedProject } from './support/session'

// What Studio does when the server fails or keeps a person waiting: it says so in place, keeps
// the menu, offers a retry that works, and never answers a struggling server with more requests.

const failure = (route: Route) =>
    route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: JSON.stringify({ error: { code: 'internal_error', message: 'Synthetic failure' } }),
    })

async function openProject(page: Page) {
    const signUp = await page.request.post('/api/auth/sign-up/email', {
        data: {
            name: 'Failure reviewer',
            email: `failed-reads-${randomUUID()}@example.test`,
            password: 'failed-reads-password',
        },
    })
    expect(signUp.status()).toBe(200)
    const created = await page.request.post('/api/projects', { data: { name: 'Failure desk' } })
    expect(created.status()).toBe(201)
    const { project } = (await created.json()) as { project: { id: string } }
    const channel = await page.request.post(`/api/projects/${project.id}/channels`, {
        data: { name: 'Hand channel' },
    })
    expect(channel.status()).toBe(201)
    return project.id
}

const pageError = (page: Page) =>
    page.getByRole('main').getByRole('heading', { name: en.common_error_title })
const menu = (page: Page) => page.getByRole('link', { name: en.planning_title, exact: true })

test('a page whose reads fail asks a few times, says so and recovers', async ({ page }) => {
    const projectId = await openProject(page)
    let requests = 0
    const reads = new RegExp(`/api/projects/${projectId}/publications(\\?|$)`)
    await page.route(reads, route => {
        requests++
        return failure(route)
    })
    await page.goto(`/dashboard/projects/${projectId}/queue`)
    // Three quiet retries come first, about seven seconds in all.
    await expect(pageError(page)).toBeVisible({ timeout: 20_000 })
    await expect(menu(page)).toBeVisible()
    // A failed read used to be asked for again without a pause, hundreds of times a second.
    expect(requests).toBeLessThan(12)

    await page.unroute(reads)
    await page.getByRole('button', { name: en.common_retry }).click()
    await expect(page.getByRole('heading', { level: 1, name: en.planning_title })).toBeVisible()
    await expect(pageError(page)).toHaveCount(0)
})

test('a project that cannot open keeps the menu and the chosen theme', async ({ page }) => {
    const projectId = await openProject(page)
    await page.addInitScript(() => localStorage.setItem('postdot-theme', 'light'))
    const reads = `**/api/projects/${projectId}/membership`
    await page.route(reads, failure)
    await page.goto(`/dashboard/projects/${projectId}/queue`)
    await expect(pageError(page)).toBeVisible()
    await expect(menu(page)).toBeVisible()
    await expect(page.locator('html')).not.toHaveClass(/dark/)

    await page.unroute(reads)
    await page.getByRole('button', { name: en.common_retry }).click()
    await expect(page.getByRole('heading', { level: 1, name: en.planning_title })).toBeVisible()
})

test('ideas that cannot be read are not called missing', async ({ page }) => {
    const projectId = await openProject(page)
    await page.route(`**/api/projects/${projectId}/ideas*`, failure)
    await page.goto(`/dashboard/projects/${projectId}/ideas`)
    await expect(page.getByText(en.common_error_title)).toBeVisible({ timeout: 20_000 })
    await expect(page.getByText(en.ideas_empty)).toHaveCount(0)
})

test('the first page shows a sign of life while the server is slow', async ({ page }) => {
    const projectId = await openProject(page)
    let release = () => {}
    const held = new Promise<void>(resolve => {
        release = resolve
    })
    await page.route(`**/api/projects/${projectId}/membership`, async route => {
        await held
        await route.continue()
    })
    await page.goto(`/dashboard/projects/${projectId}/queue`, { waitUntil: 'commit' })
    await expect(page.locator('[data-route-pending]')).toBeVisible()
    release()
    await expect(page.getByRole('heading', { level: 1, name: en.planning_title })).toBeVisible()
    await expect(page.locator('[data-route-pending]')).toHaveCount(0)
})

test('a change made elsewhere reaches an open page with one more read', async ({ page }) => {
    const projectId = await openProject(page)
    const channels = await page.request.get(`/api/projects/${projectId}/channels`)
    const [channel] = ((await channels.json()) as { channels: { id: string }[] }).channels
    await page.goto(`/dashboard/projects/${projectId}/queue`)
    await expect(page.getByRole('heading', { level: 1, name: en.planning_title })).toBeVisible()
    // The page reads itself, then once more when its live connection opens.
    await page.waitForLoadState('load')
    await page.waitForTimeout(1_500)

    let reads = 0
    const list = new RegExp(`/api/projects/${projectId}/publications(\\?|$)`)
    page.on('request', request => {
        if (request.method() === 'GET' && list.test(request.url())) reads++
    })
    const created = await page.request.post(`/api/projects/${projectId}/posts`, {
        data: {
            sourceContent: { body: { format: 'plain_text', text: 'Written elsewhere' }, media: [] },
            publications: [
                {
                    channelId: channel!.id,
                    deliveryMode: 'manual',
                    scheduledAt: Date.now() + 86_400_000,
                },
            ],
        },
    })
    expect(created.ok()).toBe(true)
    await expect(page.getByText('Written elsewhere').first()).toBeVisible()
    await page.waitForTimeout(1_500)
    // The page holds two lists, so one round is two reads. Every open tab used to make four
    // rounds for each change anyone made; a late second event may still bring one more.
    expect(reads).toBeGreaterThan(0)
    expect(reads).toBeLessThanOrEqual(4)

    // A deletion is a change like any other: the list used to keep the post until a reload.
    const { post } = (await created.json()) as { post: { id: string } }
    const deleted = await page.request.delete(`/api/projects/${projectId}/posts/${post.id}`)
    expect(deleted.ok()).toBe(true)
    await expect(page.getByText('Written elsewhere')).toHaveCount(0)

    // So is a new name for the project, which every page shows at its top.
    const renamed = await page.request.put(`/api/projects/${projectId}/name`, {
        data: { name: 'Renamed elsewhere' },
    })
    expect(renamed.ok()).toBe(true)
    await expect(page.getByText('Renamed elsewhere').first()).toBeVisible()
})

test('a team comment written elsewhere joins the open discussion', async ({ page }) => {
    const projectId = await openProject(page)
    const channels = await page.request.get(`/api/projects/${projectId}/channels`)
    const [channel] = ((await channels.json()) as { channels: { id: string }[] }).channels
    const created = await page.request.post(`/api/projects/${projectId}/posts`, {
        data: {
            sourceContent: { body: { format: 'plain_text', text: 'To discuss' }, media: [] },
            publications: [{ channelId: channel!.id, deliveryMode: 'manual' }],
        },
    })
    expect(created.status()).toBe(201)
    const { post } = (await created.json()) as { post: { id: string } }
    const comment = async (body: string) =>
        expect(
            (
                await page.request.post(`/api/projects/${projectId}/posts/${post.id}/comments`, {
                    data: { body },
                })
            ).ok()
        ).toBe(true)
    await comment('First remark')
    await page.goto(`/dashboard/projects/${projectId}/posts/${post.id}`)
    const discussion = page.getByRole('region', { name: en.post_comment_thread_title })
    await expect(discussion.getByText('First remark')).toBeVisible()
    // Past the refresh that follows the live connection, so only the event can bring it.
    await page.waitForTimeout(1_500)
    await comment('Second remark, from another tab')
    await expect(discussion.getByText('Second remark, from another tab')).toBeVisible()
})

test('a change made while the page opens still arrives', async ({ page }) => {
    const { projectId } = await createAuthenticatedProject(page)
    const channel = await page.request.post(`/api/projects/${projectId}/channels`, {
        data: { name: 'First name' },
    })
    const { id: channelId, revision } = (
        (await channel.json()) as { channel: { id: string; revision: number } }
    ).channel
    // The live connection opens late, and the change comes before it: only the recent events the
    // server repeats on connecting can bring it.
    let connect = () => {}
    const held = new Promise<void>(resolve => (connect = resolve))
    await page.route(`**/api/projects/${projectId}/events`, async route => {
        await held
        await route.continue()
    })
    await page.goto(`/dashboard/projects/${projectId}/channels`)
    await expect(page.getByText('First name', { exact: true }).first()).toBeVisible()
    const renamed = await page.request.patch(`/api/projects/${projectId}/channels/${channelId}`, {
        data: { name: 'Second name', expectedRevision: revision },
    })
    expect(renamed.status(), await renamed.text()).toBe(200)
    connect()
    await expect(page.getByText('Second name', { exact: true }).first()).toBeVisible()
})

for (const [name, lost] of [
    ['the first file', /\/assets\/index-[^/]*\.js$/],
    ['a file of the page', /\/assets\/queue-[^/]*\.js$/],
] as const) {
    test(`a page starts again by itself, once, when ${name} cannot arrive`, async ({ page }) => {
        const { projectId } = await createAuthenticatedProject(page)
        let cut = 1
        let opened = 0
        page.on('request', request => {
            if (request.isNavigationRequest()) opened += 1
        })
        await page.route(lost, route => {
            if (cut <= 0) return route.continue()
            cut -= 1
            return route.abort('failed')
        })
        const queue = page.getByRole('heading', { name: en.planning_title, level: 1 })
        await page.goto(`/dashboard/projects/${projectId}/queue`)
        await expect(queue).toBeVisible()
        expect(opened).toBe(2)

        // Cut for good: one attempt was made a moment ago, so the page waits for the person.
        cut = 1_000
        await page.reload()
        const again = page.getByRole('button', {
            name: new RegExp(`^(Reload|${en.common_retry})$`),
        })
        await expect(again).toBeVisible()
        await page.waitForTimeout(2_000)
        expect(opened).toBeLessThanOrEqual(4)
        cut = 0
        await again.click()
        await expect(queue).toBeVisible()
    })
}
