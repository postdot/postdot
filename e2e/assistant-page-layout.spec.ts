import { join } from 'node:path'

import { expect, test, type Page } from '@playwright/test'

import en from '../apps/web/messages/en.json' with { type: 'json' }
import { authenticateAsAdmin } from './support/session'

// Pages beside the Assistant respond to the width they actually get (container queries on the
// page column), so a page next to the open pane must lay out like it does on a narrow screen.
const screenshots = process.env.POSTDOT_LAYOUT_SCREENSHOTS

type Fixture = {
    readonly base: string
    readonly postId: string
    readonly publicationId: string
    readonly workspaceId: string
}

async function prepare(page: Page): Promise<Fixture> {
    await authenticateAsAdmin(page)
    const created = await page.request.post('/api/projects', {
        data: { name: 'Field Notes Editorial and Community Programme', timeZone: 'UTC' },
    })
    expect(created.status()).toBe(201)
    const { project } = await created.json()
    const channelIds = await Promise.all(
        [
            'Community newsletter for regional editors',
            'Daily.dev personal account',
            'Editorial updates and announcements',
        ].map(async name => {
            const channel = await page.request.post(`/api/projects/${project.id}/channels`, {
                data: { name },
            })
            expect(channel.status()).toBe(201)
            return ((await channel.json()) as { channel: { id: string } }).channel.id
        })
    )
    async function createPost(title: string, scheduledAt: number | null) {
        const response = await page.request.post(`/api/projects/${project.id}/posts`, {
            data: {
                title,
                sourceContent: {
                    body: { format: 'plain_text', text: 'A look at the month ahead.' },
                    media: [],
                },
                publications: channelIds.map(channelId => ({
                    channelId,
                    deliveryMode: 'manual',
                    ...(scheduledAt === null ? {} : { scheduledAt }),
                })),
            },
        })
        expect(response.status()).toBe(201)
        return response.json()
    }
    const tomorrow = Date.now() + 86_400_000
    const [scheduled] = await Promise.all([
        createPost(
            'December field notes, community events and the regional editors meeting',
            tomorrow
        ),
        createPost('Draft without a time for the January programme', null),
        // A manual publication whose time has passed is due by hand: the fourth summary figure.
        createPost('Regional editors meeting notes to publish by hand', Date.now() + 2_000),
    ])
    await page.route('**/api/assistant', route =>
        route.fulfill({ json: { enabled: true, hasConversation: true } })
    )
    await page.route('**/api/assistant/stream', route =>
        route.fulfill({
            contentType: 'text/event-stream',
            body: `event: frame\ndata: ${JSON.stringify({
                entries: [
                    { id: '1', role: 'user', text: 'What is due this week?' },
                    {
                        id: '2',
                        role: 'assistant',
                        text: 'Three publications go out tomorrow on every channel.',
                    },
                ],
                approvals: [],
            })}\n\n`,
        })
    )
    return {
        base: `/dashboard/projects/${project.id}`,
        postId: scheduled.post.id,
        publicationId: scheduled.publications[0].id,
        workspaceId: project.workspaceId,
    }
}

async function openPane(page: Page) {
    const launcher = page.getByRole('button', { name: new RegExp(`^${en.assistant_open}`) })
    await launcher.click()
    await expect(launcher).toBeHidden()
    await expect(page.getByRole('log')).toBeVisible()
}

/** Horizontal overflow of the document, the page column, or any element that does not scroll. */
async function horizontalOverflow(page: Page) {
    return page.evaluate(() => {
        const column = document.querySelector<HTMLElement>('[data-dashboard-scroll]')!
        const found: string[] = []
        if (document.documentElement.scrollWidth > document.documentElement.clientWidth + 1)
            found.push('document')
        if (column.scrollWidth > column.clientWidth + 1) found.push('page column')
        const limit = column.getBoundingClientRect().right + 1
        for (const element of column.querySelectorAll<HTMLElement>('*')) {
            const rect = element.getBoundingClientRect()
            if (rect.width === 0 || rect.right <= limit) continue
            // Content inside its own horizontal scroller (calendar grids, tables) may extend.
            let scroller = element.parentElement
            let clipped = false
            while (scroller && scroller !== column) {
                const { overflowX } = getComputedStyle(scroller)
                if (overflowX !== 'visible') {
                    clipped = true
                    break
                }
                scroller = scroller.parentElement
            }
            if (!clipped) {
                found.push(`${element.tagName.toLowerCase()}: ${element.textContent?.slice(0, 40)}`)
                break
            }
        }
        return found
    })
}

async function capture(page: Page, width: number, name: string) {
    if (!screenshots) return
    await page.waitForLoadState('networkidle')
    await page.evaluate(async () => document.fonts.ready.then(() => undefined))
    await page.screenshot({ path: join(screenshots, `${width}-${name}.png`) })
}

for (const width of [1280, 1440]) {
    test(`keeps every Studio page free of overlap and overflow beside the assistant at ${width}px`, async ({
        page,
    }) => {
        test.setTimeout(180_000)
        await page.setViewportSize({ width, height: 900 })
        const fixture = await prepare(page)
        const context = `projectId=${fixture.base.split('/').at(-1)}&workspaceId=${fixture.workspaceId}`
        const pages: readonly (readonly [string, string])[] = [
            ['overview', `${fixture.base}/overview`],
            ['queue', `${fixture.base}/queue`],
            ['new-post', `${fixture.base}/publications/new`],
            ['post', `${fixture.base}/posts/${fixture.postId}`],
            ['publication', `${fixture.base}/publications/${fixture.publicationId}`],
            ['media', `${fixture.base}/media`],
            ['channels', `${fixture.base}/channels`],
            ['performance', `${fixture.base}/performance`],
            ['tags', `${fixture.base}/tags`],
            ['project-settings', `${fixture.base}/settings`],
            ['workspace-channels', `/dashboard/channels?${context}`],
            ['preferences', `/dashboard/preferences?${context}`],
            ['installation-general', `/dashboard/settings/general?${context}`],
            ['installation-security', `/dashboard/settings/security?${context}`],
            ['installation-email', `/dashboard/settings/email?${context}`],
            ['installation-access', `/dashboard/settings/access?${context}`],
            ['installation-diagnostics', `/dashboard/settings/diagnostics?${context}`],
        ]
        for (const [name, path] of pages) {
            await test.step(name, async () => {
                await page.goto(path)
                await expect(page.locator('[data-dashboard-scroll] h1').first()).toBeVisible()
                await openPane(page)
                await expect(
                    page.locator('[data-dashboard-scroll] [data-slot="skeleton"]')
                ).toHaveCount(0)
                await capture(page, width, name)
                expect(await horizontalOverflow(page), name).toEqual([])
            })
        }
    })
}

test('lays out the overview summary without overlap beside the assistant at 1280px', async ({
    page,
}) => {
    await page.setViewportSize({ width: 1280, height: 900 })
    const fixture = await prepare(page)
    await page.goto(`${fixture.base}/overview`)
    await expect(page.getByRole('heading', { name: en.nav_overview, exact: true })).toBeVisible()
    await openPane(page)
    const summary = page.locator('[data-overview-status]')
    // The strip's states are plural messages: one branch per CLDR category.
    const unscheduled = en.overview_status_unscheduled
    const unscheduledLabel = Array.isArray(unscheduled)
        ? (unscheduled[0]?.match['countPlural=other'] ?? '')
        : unscheduled
    await expect(summary.getByText(unscheduledLabel)).toBeVisible()
    await expect(summary.getByText(en.overview_widget_manual_due)).toBeVisible({ timeout: 20_000 })
    const boxes = await summary.evaluate(section =>
        [...section.querySelectorAll<HTMLElement>('[data-summary-item]')].map(item => {
            const { left, right, top, bottom } = item.getBoundingClientRect()
            return { text: item.textContent ?? '', left, right, top, bottom }
        })
    )
    expect(boxes.length).toBeGreaterThanOrEqual(4)
    for (const [index, box] of boxes.entries()) {
        for (const other of boxes.slice(index + 1)) {
            const overlaps =
                box.left < other.right - 0.5 &&
                other.left < box.right - 0.5 &&
                box.top < other.bottom - 0.5 &&
                other.top < box.bottom - 0.5
            expect(overlaps, `${box.text} overlaps ${other.text}`).toBe(false)
        }
    }
    // A shortened label keeps its full text available through the shared tooltip.
    await expect(
        summary.locator('[data-summary-item][data-slot="tooltip-trigger"]').first()
    ).toBeAttached()
    expect(await horizontalOverflow(page)).toEqual([])

    // The pane starts at 26 rem and can be resized from the keyboard; the page reflows.
    const pane = page.locator('#assistant-conversation-pane')
    const separator = page.getByRole('separator', { name: en.assistant_resize_pane })
    expect((await pane.boundingBox())!.width).toBe(416)
    await separator.focus()
    await separator.press('ArrowLeft')
    await expect.poll(async () => (await pane.boundingBox())!.width).toBe(440)
    await expect(separator).toHaveAttribute('aria-valuenow', '440')
    await separator.press('End')
    await expect.poll(async () => (await pane.boundingBox())!.width).toBe(320)
    expect(await horizontalOverflow(page)).toEqual([])
})

test('keeps the floating launcher off narrow screens where the mode switch is visible', async ({
    page,
}) => {
    await page.setViewportSize({ width: 390, height: 844 })
    const { base } = await prepare(page)
    await page.goto(`${base}/overview`)
    await expect(page.locator('[data-assistant-launcher]')).toHaveCount(0)
    await expect(
        page.getByRole('button', { name: en.assistant_title, exact: true }).first()
    ).toBeVisible()
})
