import { expect, test, type Page, type Route } from '@playwright/test'

import en from '../apps/web/messages/en.json' with { type: 'json' }
import { createAuthenticatedProject } from './support/session'

// The composer must never swallow a click while its server draft is (re)loading:
// a background refetch never re-enters a blocking state once the draft has landed,
// and a first load shows the loading shape instead of controls that look clickable
// and do nothing. Each scenario holds the draft read open with page.route, acts
// during the hold, then releases and asserts the interaction held.

test.use({ timezoneId: 'UTC' })

async function holdReads(page: Page, pattern: string | ((url: URL) => boolean), method = 'GET') {
    let open = false
    const gates: Array<() => void> = []
    const handler = (route: Route) => {
        if (route.request().method() !== method) {
            void route.continue()
            return
        }
        if (open) {
            void route.continue()
            return
        }
        gates.push(() => void route.continue())
    }
    if (typeof pattern === 'string') await page.route(pattern, handler)
    else await page.route(url => pattern(new URL(url)), handler)
    const release = () => {
        open = true
        for (const gate of gates) gate()
        gates.length = 0
    }
    return {
        release,
        stop: async () => {
            release()
            if (typeof pattern === 'string') await page.unroute(pattern)
        },
    }
}

async function setupPost(page: Page) {
    const { projectId } = await createAuthenticatedProject(page, { timeZone: 'UTC' })
    const api = `/api/projects/${projectId}`
    const channelNames = ['Tide gauge on Mastodon', 'Tide gauge on LinkedIn']
    const channelIds: string[] = []
    for (const name of channelNames) {
        const created = await page.request.post(`${api}/channels`, {
            data: { name, profile: 'manual-message' },
        })
        expect(created.ok()).toBe(true)
        channelIds.push(((await created.json()) as { channel: { id: string } }).channel.id)
    }
    const body = 'A post about the tide gauge, written for two channels.'
    const created = await page.request.post(`${api}/posts`, {
        data: {
            sourceContent: { body: { format: 'plain_text', text: body }, media: [] },
            publications: channelIds.map(channelId => ({
                channelId,
                deliveryMode: 'manual',
                targetContent: { body, media: [] },
            })),
        },
    })
    expect(created.ok()).toBe(true)
    const { post } = (await created.json()) as { post: { id: string } }
    return { projectId, channelNames, channelIds, postId: post.id, body }
}

const newEditor = (page: Page) =>
    page.getByRole('textbox', { name: en.publication_new_source_content, exact: true })

test('new composer: a slow first draft read shows the skeleton, never a dead form', async ({
    page,
}) => {
    test.setTimeout(120_000)
    const { projectId } = await setupPost(page)
    const reads = await holdReads(
        page,
        url => url.pathname === `/api/projects/${projectId}/publication-composer-draft`
    )
    try {
        await page.goto(`/dashboard/projects/${projectId}/publications/new`)
        await expect(page.locator('[data-new-publication-loading="true"]')).toBeVisible()
        await expect(newEditor(page)).toHaveCount(0)
        reads.release()
        await expect(newEditor(page)).toBeVisible({ timeout: 20_000 })
        await newEditor(page).fill('Typed after the draft landed')
        await expect(newEditor(page)).toHaveText('Typed after the draft landed')
    } finally {
        await reads.stop()
    }
})

test('new composer: a slow reload keeps typed work and never looks clickable while closed', async ({
    page,
}) => {
    test.setTimeout(120_000)
    const { projectId } = await setupPost(page)
    await page.goto(`/dashboard/projects/${projectId}/publications/new`)
    await expect(newEditor(page)).toBeVisible()
    await newEditor(page).fill('Work typed before the reload')
    await expect(page.getByText(en.publication_new_autosave_saved, { exact: true })).toBeVisible({
        timeout: 20_000,
    })

    const reads = await holdReads(
        page,
        url => url.pathname === `/api/projects/${projectId}/publication-composer-draft`
    )
    try {
        await page.reload()
        // Returning with a recovery copy is still a first load: the skeleton stands in
        // for the composer instead of a blank form that looks editable and ignores taps.
        await expect(page.locator('[data-new-publication-loading="true"]')).toBeVisible()
        await expect(newEditor(page)).toHaveCount(0)
        reads.release()
        await expect(newEditor(page)).toBeVisible({ timeout: 20_000 })
        await expect(newEditor(page)).toHaveText('Work typed before the reload')
    } finally {
        await reads.stop()
    }
})

test('existing post: a slow lifecycle read paints the skeleton, never a blank page', async ({
    page,
}) => {
    test.setTimeout(120_000)
    const { projectId, postId } = await setupPost(page)
    const reads = await holdReads(
        page,
        url => url.pathname === `/api/projects/${projectId}/lifecycle/state`
    )
    try {
        await page.goto(`/dashboard/projects/${projectId}/posts/${postId}`)
        await expect(page.locator('[data-page-loading]')).toBeVisible({ timeout: 20_000 })
        await expect(newEditor(page)).toHaveCount(0)
        reads.release()
        await expect(newEditor(page)).toBeVisible({ timeout: 20_000 })
    } finally {
        await reads.stop()
    }
})

test('existing post: a slow first read shows the skeleton and then the editor', async ({
    page,
}) => {
    test.setTimeout(120_000)
    const { projectId, postId } = await setupPost(page)
    const reads = await holdReads(
        page,
        url =>
            url.pathname === `/api/projects/${projectId}/posts/${postId}` ||
            url.pathname.endsWith('/editor')
    )
    try {
        await page.goto(`/dashboard/projects/${projectId}/posts/${postId}`)
        await expect(page.locator('[data-page-loading]')).toBeVisible()
        await expect(newEditor(page)).toHaveCount(0)
        reads.release()
        await expect(newEditor(page)).toBeVisible({ timeout: 20_000 })
    } finally {
        await reads.stop()
    }
})

test('existing post: clicks land during a background refetch', async ({ page }) => {
    test.setTimeout(120_000)
    const { projectId, postId, channelNames } = await setupPost(page)
    await page.goto(`/dashboard/projects/${projectId}/posts/${postId}`)
    await expect(newEditor(page)).toBeVisible()
    await expect(newEditor(page)).toHaveText(
        'A post about the tide gauge, written for two channels.'
    )

    const reads = await holdReads(
        page,
        url =>
            url.pathname === `/api/projects/${projectId}/posts/${postId}` ||
            url.pathname.endsWith('/editor')
    )
    try {
        // A window-focus refetch, held open: the composer must stay interactive.
        await page.evaluate(() => window.dispatchEvent(new Event('focus')))
        await page.waitForTimeout(300)
        const schedule = page.getByRole('button', {
            name: `${channelNames[0]}: When and how`,
            exact: true,
        })
        await schedule.scrollIntoViewIfNeeded()
        await expect(schedule).toBeEnabled()
        await schedule.click()
        await expect(
            page.getByRole('button', { name: en.editor_deliver_at, exact: true }).first()
        ).toBeVisible({ timeout: 10_000 })
        await page.keyboard.press('Escape')
        reads.release()
        await expect(newEditor(page)).toBeVisible()
    } finally {
        await reads.stop()
    }
})

test.describe('phone 390x844 touch', () => {
    test.use({
        viewport: { width: 390, height: 844 },
        hasTouch: true,
        isMobile: true,
        userAgent:
            'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
    })

    test('phone: a tap during the slow first draft read is visibly prevented, then typing works', async ({
        page,
    }) => {
        test.setTimeout(120_000)
        const { projectId } = await setupPost(page)
        const reads = await holdReads(
            page,
            url => url.pathname === `/api/projects/${projectId}/publication-composer-draft`
        )
        try {
            await page.goto(`/dashboard/projects/${projectId}/publications/new`)
            const skeleton = page.locator('[data-new-publication-loading="true"]')
            await expect(skeleton).toBeVisible()
            await expect(newEditor(page)).toHaveCount(0)
            const box = await skeleton.boundingBox()
            expect(box).not.toBeNull()
            await page.touchscreen.tap(box!.x + box!.width / 2, box!.y + box!.height / 2)
            await expect(newEditor(page)).toHaveCount(0)
            reads.release()
            await expect(newEditor(page)).toBeVisible({ timeout: 20_000 })
            await newEditor(page).tap()
            await page.keyboard.type('Typed on the phone after load')
            await expect(newEditor(page)).toHaveText('Typed on the phone after load')
        } finally {
            await reads.stop()
        }
    })

    test('phone: a tap on a channel lands during a background refetch of the post', async ({
        page,
    }) => {
        test.setTimeout(120_000)
        const { projectId, postId, channelNames } = await setupPost(page)
        await page.goto(`/dashboard/projects/${projectId}/posts/${postId}`)
        await expect(newEditor(page)).toBeVisible({ timeout: 20_000 })

        const reads = await holdReads(
            page,
            url =>
                url.pathname === `/api/projects/${projectId}/posts/${postId}` ||
                url.pathname.endsWith('/editor')
        )
        try {
            await page.evaluate(() => window.dispatchEvent(new Event('focus')))
            await page.waitForTimeout(300)
            const tab = page.getByRole('button', { name: channelNames[1]!, exact: true })
            await tab.scrollIntoViewIfNeeded()
            await expect(tab).toBeEnabled()
            await tab.tap()
            reads.release()
            // The tap queued through the refetch: the second channel is the open scope.
            await expect.poll(() => page.url(), { timeout: 20_000 }).toContain('publicationId=')
        } finally {
            await reads.stop()
        }
    })
})

test('existing post: each tab recovers its own unsaved text after a refresh', async ({
    page,
    context,
}) => {
    const { projectId, postId, body } = await setupPost(page)
    const url = `/dashboard/projects/${projectId}/posts/${postId}`
    const other = await context.newPage()
    const composition = (url: URL) =>
        url.pathname === `/api/projects/${projectId}/posts/${postId}/composition`
    await context.route(composition, route => route.abort())
    for (const tab of [page, other]) {
        await tab.goto(url)
        await expect(newEditor(tab)).toHaveText(body)
    }
    for (const [tab, text] of [
        [page, 'First tab edits'],
        [other, 'Second tab edits'],
    ] as const) {
        const failed = tab.waitForEvent('requestfailed', request =>
            composition(new URL(request.url()))
        )
        await newEditor(tab).fill(text)
        await failed
    }
    await page.reload()
    await expect(newEditor(page)).toHaveText('First tab edits')
    await other.reload()
    await expect(newEditor(other)).toHaveText('Second tab edits')
})

test('saving as an idea prevents typing into the draft it is about to clear', async ({ page }) => {
    const { projectId } = await setupPost(page)
    const idea = (url: URL) => url.pathname === `/api/projects/${projectId}/ideas`
    const writes = await holdReads(page, idea, 'POST')
    try {
        await page.goto(`/dashboard/projects/${projectId}/publications/new`)
        await newEditor(page).fill('Idea in progress')
        await page.getByRole('button', { name: en.composer_more_actions_label }).click()
        const sent = page.waitForRequest(
            request => idea(new URL(request.url())) && request.method() === 'POST'
        )
        await page
            .getByRole('menuitem', { name: new RegExp(en.composer_save_as_idea_label) })
            .click()
        await sent
        await expect(newEditor(page)).not.toBeEditable()
        writes.release()
        await expect(page).toHaveURL(/\/ideas$/)
    } finally {
        await writes.stop()
    }
})
