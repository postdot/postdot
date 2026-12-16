import { randomUUID } from 'node:crypto'

import { expect, type Locator, type Page, test } from '@playwright/test'

import en from '../apps/web/messages/en.json' with { type: 'json' }
import AxeBuilder from './support/accessibility'
import { createAuthenticatedProject } from './support/session'

// What the Studio frame owes the browser beyond a working flow: a switch thumb centred at
// every root font size, a geometry that stays put while a selection changes, and no automated
// accessibility violation on the core project surfaces.

// GH #195: selecting a tab or a segment never moves, resizes or hides another one.
test('keeps tab rows and segmented controls in place across selection', async ({ page }) => {
    test.setTimeout(90_000)
    await page.setViewportSize({ width: 1440, height: 900 })
    const projectId = await seedQueueNeedingAttention(page)

    await page.goto(`/dashboard/projects/${projectId}/queue`)
    const filters = page.getByRole('tablist').first()
    const tabs = filters.getByRole('tab')
    await expect(tabs.first()).toBeVisible()
    // The baseline shows the Needs attention counter, which used to vanish on other tabs.
    await expect(filters.getByRole('tab', { name: `${en.queue_attention} 1` })).toBeVisible()
    await expectStableAcrossSelection(tabs, async item => {
        await item.click()
        await expect(item).toHaveAttribute('aria-selected', 'true')
    })

    await page.getByRole('tab', { name: new RegExp(`^${en.queue_all} `) }).click()
    const views = page.getByRole('group', { name: en.queue_view_label, exact: true })
    await expectStableAcrossSelection(views.getByRole('button'), async item => {
        await item.click()
        await expect(item).toHaveAttribute('aria-pressed', 'true')
    })

    await page.goto(`/dashboard/projects/${projectId}/overview`)
    const calendarViews = page.getByRole('group', { name: en.calendar_select_view, exact: true })
    await expect(calendarViews.getByRole('button').first()).toBeVisible()
    await expectStableAcrossSelection(calendarViews.getByRole('button'), async item => {
        await item.click()
        await expect(item).toHaveAttribute('aria-pressed', 'true')
    })
})

type Box = { readonly x: number; readonly y: number; readonly width: number }

async function boxes(items: Locator): Promise<readonly Box[]> {
    return items.evaluateAll(elements =>
        elements.map(element => {
            const rect = element.getBoundingClientRect()
            return {
                x: Math.round(rect.x * 10) / 10,
                y: Math.round(rect.y * 10) / 10,
                width: Math.round(rect.width * 10) / 10,
            }
        })
    )
}

async function expectStableAcrossSelection(
    items: Locator,
    select: (item: Locator) => Promise<void>
): Promise<void> {
    const count = await items.count()
    expect(count).toBeGreaterThan(1)
    // Settle on the last item first, so the baseline is not taken mid-transition.
    await select(items.last())
    const baseline = await boxes(items)
    for (let index = 0; index < count; index += 1) {
        await select(items.nth(index))
        await expect.poll(() => boxes(items)).toEqual(baseline)
    }
}

async function seedQueueNeedingAttention(page: Page): Promise<string> {
    const signUp = await page.request.post('/api/auth/sign-up/email', {
        data: {
            name: 'Selection reviewer',
            email: `selection-${randomUUID()}@example.test`,
            password: 'selection-reviewer-password',
        },
    })
    expect(signUp.status()).toBe(200)
    const created = await page.request.post('/api/projects', { data: { name: 'Steady tabs' } })
    expect(created.status()).toBe(201)
    const { project } = (await created.json()) as { project: { id: string } }
    const channelResponse = await page.request.post(`/api/projects/${project.id}/channels`, {
        data: { name: 'Hand channel' },
    })
    expect(channelResponse.status()).toBe(201)
    const { channel } = (await channelResponse.json()) as { channel: { id: string } }
    // One manual publication falls due (Needs attention), one stays scheduled.
    for (const [text, scheduledAt] of [
        ['Due now', Date.now() + 1_500],
        ['Later this week', Date.now() + 3 * 24 * 60 * 60 * 1_000],
    ] as const) {
        const post = await page.request.post(`/api/projects/${project.id}/posts`, {
            data: {
                sourceContent: { body: { format: 'plain_text', text }, media: [] },
                publications: [{ channelId: channel.id, deliveryMode: 'manual', scheduledAt }],
            },
        })
        expect(post.ok()).toBe(true)
    }
    await expect
        .poll(async () => {
            const due = await page.request.get(`/api/projects/${project.id}/publications/due`)
            return ((await due.json()) as { publications: unknown[] }).publications.length
        })
        .toBe(1)
    return project.id
}

type ComputedStyleView = {
    getComputedStyle: (element: unknown) => {
        flexWrap: string
    }
}

// DESIGN-121: an empty queue offers no tabs until a filter is asked for, its header keeps the
// title beside the Add channel action and no return control, and the header does not scroll
// sideways at 1280, 768 or 390. Batch C lets the tab strip pan as one row instead of wrapping.
// A raw centre tap still switches the tab.
test('wraps queue filters without introducing horizontal scrolling', async ({ page }) => {
    test.setTimeout(30_000)

    const suffix = randomUUID().slice(0, 8)
    await createAccountAndProject(page, suffix)
    await page.goto(page.url().replace(/\/overview$/, '/queue'))
    // Q5: an empty queue shows no tabs or filters.
    await expect(page.getByRole('tablist')).toHaveCount(0)
    await page.goto(`${page.url()}?filter=scheduled`)
    // ADR-103 §2: a sidebar destination has no return control.
    await expect(page.locator('main [data-page-header] a[aria-label^="Back to"]')).toHaveCount(0)

    await expect(page.getByRole('button', { name: 'Add channel', exact: true })).toHaveAttribute(
        'href',
        /\/channels\?add=true$/
    )
    const filterList = page.getByRole('tablist').first()
    await expect(filterList).toBeVisible()
    // Batch C: every tab states its count on the same basis, so a zero is written out
    // rather than the number appearing and disappearing as rows arrive.
    await expect(page.getByRole('tab', { name: 'Scheduled 0', exact: true })).toHaveText(
        'Scheduled 0'
    )

    for (const width of [1280, 768, 390]) {
        await page.setViewportSize({ width, height: 900 })
        const header = await page.locator('main [data-page-header]').evaluate(element => {
            const title = element.querySelector('h1')?.getBoundingClientRect()
            const action = element.querySelector('a[href*="/channels"]')?.getBoundingClientRect()
            const bounds = element.getBoundingClientRect()
            if (!title || !action) throw new Error('Queue header controls are missing')
            return {
                leftDelta: Math.abs(title.left - bounds.left),
                controlsOverlap:
                    action.left < title.right &&
                    action.top < title.bottom &&
                    action.bottom > title.top,
            }
        })
        expect(header.leftDelta).toBeLessThanOrEqual(1)
        expect(header.controlsOverlap).toBe(false)

        const metrics = await filterList.evaluate(element => {
            const view = element.ownerDocument.defaultView as unknown as ComputedStyleView
            const style = view.getComputedStyle(element)
            const tops = new Set(
                Array.from(element.children, child => Math.round(child.getBoundingClientRect().top))
            )
            return {
                clientWidth: element.clientWidth,
                flexWrap: style.flexWrap,
                rows: tops.size,
            }
        })

        // Batch C (QA1B-2): the strip is one row that pans sideways when the tabs
        // do not fit, so the active tab's underline never detaches from it.
        expect(metrics.flexWrap).toBe('nowrap')
        expect(metrics.rows).toBe(1)
        expect(metrics.clientWidth).toBeGreaterThan(0)
    }

    // rc-journeys-01: at phone width a raw centre tap (no actionability
    // wait) must switch the queue tab, exactly like a finger tap.
    const draftsTab = page.getByRole('tab', { name: 'Drafts 0', exact: true })
    await expect(draftsTab).toBeVisible()
    // The strip pans, so the tab is brought into the viewport before a raw tap
    // is aimed at its centre.
    await draftsTab.scrollIntoViewIfNeeded()
    const draftsBox = await draftsTab.boundingBox()
    if (draftsBox === null) throw new Error('The Drafts tab has no bounding box')
    await page.mouse.click(draftsBox.x + draftsBox.width / 2, draftsBox.y + draftsBox.height / 2)
    await expect(page).toHaveURL(/\/queue\?filter=draft$/)
    await expect(page.getByText('No drafts', { exact: true })).toBeVisible()
    await expect(page.locator('[data-publication-empty-state="true"]')).toBeVisible()
    await expect(page.locator('[data-publication-empty-illustration="true"]')).toHaveCount(1)
    await expect(page.getByText('Saved drafts will appear here.', { exact: true })).toHaveCount(0)

    await page.getByRole('tab', { name: 'All 0', exact: true }).click()
    await expect(page).toHaveURL(/\/queue$/)
    await expect(page.getByRole('tablist')).toHaveCount(0)
})

async function createAccountAndProject(page: Page, suffix: string): Promise<void> {
    await createAuthenticatedProject(page, {
        name: `E2E-121 filters project ${suffix}`,
        navigateToOverview: true,
    })
}

// Folded from switch-geometry.spec.ts.

for (const rootSize of [14, 16, 20]) {
    test(`centers the switch thumb at a ${rootSize}px root font size`, async ({ page }) => {
        const { projectId } = await createAuthenticatedProject(page, {
            name: `Switch project ${randomUUID()}`,
        })
        await page.goto(`/dashboard/projects/${projectId}/overview`)
        await page.evaluate(size => {
            document.documentElement.style.fontSize = `${size}px`
        }, rootSize)
        await expect(page.locator('html')).toHaveCSS('font-size', `${rootSize}px`)
        await page.getByRole('button', { name: 'Search Postdot', exact: true }).click()
        const track = page.getByRole('switch', { name: 'All projects', exact: true })

        const near = (rootSize * 3) / 16
        const far = (rootSize * 21) / 16
        for (const checked of [true, false]) {
            if (!checked) await track.click()
            await expect(track).toHaveAttribute('aria-checked', String(checked))
            await expect.soft
                .poll(
                    () =>
                        track.locator('[data-slot="switch-thumb"]').evaluate(thumb => {
                            const outer = thumb.parentElement!.getBoundingClientRect()
                            const inner = thumb.getBoundingClientRect()
                            return {
                                left: inner.left - outer.left,
                                right: outer.right - inner.right,
                                top: inner.top - outer.top,
                                bottom: outer.bottom - inner.bottom,
                            }
                        }),
                    { message: `Thumb gaps with checked=${checked}`, timeout: 2000 }
                )
                .toEqual({
                    left: checked ? far : near,
                    right: checked ? near : far,
                    top: near,
                    bottom: near,
                })
        }
    })
}

// Folded from accessibility-smoke.spec.ts.

test('keeps core project surfaces free of automated accessibility violations', async ({ page }) => {
    test.setTimeout(120_000)

    const projectId = await createSmokeAccountAndProject(page, randomUUID().slice(0, 8))

    for (const path of [
        'overview',
        'performance',
        'queue',
        'media',
        'channels',
        'tags',
        'access',
        'invitations',
        'publications/new',
    ]) {
        await page.goto(`/dashboard/projects/${projectId}/${path}`)
        await expect(page.locator('[data-dashboard-scroll]')).toBeVisible()
        // The shell is on screen before the route's own frame is, so audit the page and not
        // the gap: every surface here draws its title as the level-one heading.
        await expect(page.getByRole('heading', { level: 1 })).toBeVisible()

        const results = await new AxeBuilder({ page }).analyze()
        expect(results.violations, `Accessibility violations on ${path}`).toEqual([])
    }

    // Command palette dialog accessibility
    await page.keyboard.press('Control+k')
    await expect(page.locator('[role="dialog"]')).toBeVisible()
    const paletteResults = await new AxeBuilder({ page }).analyze()
    expect(paletteResults.violations, 'Accessibility violations on search palette dialog').toEqual(
        []
    )
    await page.keyboard.press('Escape')
    await expect(page.locator('[role="dialog"]')).toBeHidden()
})

async function createSmokeAccountAndProject(page: Page, suffix: string): Promise<string> {
    const { projectId } = await createAuthenticatedProject(page, {
        name: `E2E accessibility project ${suffix}`,
    })
    return projectId
}
