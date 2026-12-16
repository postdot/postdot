import { chromium } from '@playwright/test'

/**
 * INP-like interaction measure for the Studio queue at 1,000 loaded rows
 * (server-performance-2026-12-16 follow-up). Signs in, opens the project
 * queue in the per-channel view, clicks "Load more" until 1,000 publications
 * are loaded, scrolls through the list, then times gestures (tab switches,
 * row checkbox, search typing) two ways: the in-page input-to-paint latency
 * (click event to the second painted frame after it, the INP definition)
 * and the Playwright wall time around the same gesture. Long tasks are
 * recorded per gesture; a Playwright trace captures everything.
 *
 * Loaded-row count comes from page clicks (agenda height), not DOM rows:
 * every loaded row stays mounted behind content-visibility.
 *
 * Env: PERF_BASE_URL, PERF_EMAIL, PERF_PASSWORD, PERF_PROJECT_ID,
 * PERF_TRACE_PATH (default /tmp/perf-queue-trace.zip), PERF_TARGET_ROWS
 * (default 1000), PERF_VIEWPORT_WIDTH (default 1280; below 600 emulates a
 * phone viewport).
 */

const baseUrl = process.env.PERF_BASE_URL
const email = process.env.PERF_EMAIL
const password = process.env.PERF_PASSWORD
const projectId = process.env.PERF_PROJECT_ID
if (
    baseUrl === undefined ||
    email === undefined ||
    password === undefined ||
    projectId === undefined
) {
    throw new Error(
        'usage: PERF_BASE_URL=.. PERF_EMAIL=.. PERF_PASSWORD=.. PERF_PROJECT_ID=.. bun scripts/perf-interaction.ts'
    )
}
const targetRows = Number(process.env.PERF_TARGET_ROWS ?? 1000)
const tracePath = process.env.PERF_TRACE_PATH ?? '/tmp/perf-queue-trace.zip'
const viewportWidth = Number(process.env.PERF_VIEWPORT_WIDTH ?? 1280)

const browser = await chromium.launch({ args: ['--disable-gpu'] })
const context = await browser.newContext({
    viewport: { width: viewportWidth, height: 800 },
    isMobile: viewportWidth < 600,
    hasTouch: viewportWidth < 600,
})
await context.tracing.start({ screenshots: true, snapshots: true })
const page = await context.newPage()
await page.addInitScript(() => {
    const windowWithTasks = window as unknown as {
        __longTasks: number[]
        __inp: { label: string; ms: number }[]
    }
    windowWithTasks.__longTasks = []
    windowWithTasks.__inp = []
    new PerformanceObserver(list => {
        for (const entry of list.getEntries()) windowWithTasks.__longTasks.push(entry.duration)
        // cspell:disable-next-line
    }).observe({ entryTypes: ['longtask'] })
    document.addEventListener(
        'click',
        event => {
            const target = event.target as HTMLElement
            const label =
                target.closest('[role="tab"]')?.textContent?.trim() ??
                (target.closest('[data-publication-selection-toggle]') !== null
                    ? 'checkbox'
                    : 'other')
            const started = event.timeStamp
            requestAnimationFrame(() =>
                requestAnimationFrame(() => {
                    windowWithTasks.__inp.push({
                        label,
                        ms: performance.now() - started,
                    })
                })
            )
        },
        true
    )
})

try {
    await page.goto(`${baseUrl}/login`)
    await page.getByRole('textbox', { name: /email/i }).fill(email)
    await page.getByRole('textbox', { name: /password/i }).fill(password)
    await page.getByRole('button', { name: 'Sign in', exact: true }).click()
    await page.waitForURL(/dashboard/, { timeout: 30_000 })
    await page.goto(`${baseUrl}/dashboard/projects/${projectId}/queue`)
    await page.waitForSelector('[data-queue-agenda]', { timeout: 60_000 })

    await page
        .getByRole('button', { name: /per channel/i })
        .first()
        .click()
    await page.waitForTimeout(300)
    const loadMore = page.getByRole('button', { name: /load more/i }).first()
    // Load by measured agenda height, not click count: clicks during a
    // refetch can be no-ops (fetchNextPage while the query refetches), and
    // the windowed agenda keeps total height honest via its spacers.
    const agendaHeight = () =>
        page.evaluate(
            () => document.querySelector('[data-queue-agenda]')?.getBoundingClientRect().height ?? 0
        )
    let loadedRows = 0
    for (let attempt = 0; attempt < 40; attempt += 1) {
        loadedRows = Math.round((await agendaHeight()) / 44)
        if (loadedRows >= targetRows) break
        if ((await loadMore.count()) === 0) break
        await loadMore.click()
        await page.waitForTimeout(700)
    }
    loadedRows = Math.round((await agendaHeight()) / 44)

    // Scroll through the loaded list: every rendered row key is collected, so
    // the count proves windowing exposes all loaded rows while scrolling.
    const seenRowKeys = new Set<string>()
    await page.evaluate(() => {
        const agenda = document.querySelector('[data-queue-agenda]')
        const scroller = agenda?.closest<HTMLElement>('[data-dashboard-scroll]')
        if (
            scroller !== null &&
            scroller !== undefined &&
            (getComputedStyle(scroller).overflowY === 'auto' ||
                getComputedStyle(scroller).overflowY === 'scroll')
        ) {
            scroller.scrollTop = 0
        } else {
            window.scrollTo(0, 0)
        }
    })
    await page.waitForTimeout(600)
    for (let attempt = 0; attempt < 40; attempt += 1) {
        const keys = await page
            .locator('[data-queue-agenda] [data-queue-row-key]')
            .evaluateAll(elements =>
                elements.map(element => element.getAttribute('data-queue-row-key') ?? '')
            )
        for (const key of keys) seenRowKeys.add(key)
        const atBottom = await page.evaluate(() => {
            const agenda = document.querySelector('[data-queue-agenda]')
            const scroller = agenda?.closest<HTMLElement>('[data-dashboard-scroll]')
            const bounded =
                scroller !== null &&
                scroller !== undefined &&
                (getComputedStyle(scroller).overflowY === 'auto' ||
                    getComputedStyle(scroller).overflowY === 'scroll')
            const target = bounded ? scroller : document.scrollingElement
            if (target === null || target === undefined) return true
            const max = target.scrollHeight - target.clientHeight
            if (target.scrollTop >= max - 4) return true
            target.scrollTop = Math.min(target.scrollTop + 2000, max)
            return false
        })
        await page.waitForTimeout(250)
        if (atBottom) break
    }
    await page.evaluate(() => {
        const agenda = document.querySelector('[data-queue-agenda]')
        const scroller = agenda?.closest<HTMLElement>('[data-dashboard-scroll]')
        if (
            scroller !== null &&
            scroller !== undefined &&
            (getComputedStyle(scroller).overflowY === 'auto' ||
                getComputedStyle(scroller).overflowY === 'scroll')
        ) {
            scroller.scrollTop = 0
        } else {
            window.scrollTo(0, 0)
        }
    })
    await page.waitForTimeout(4000)

    const gestures: {
        readonly name: string
        readonly inpMs: number
        readonly wallMs: number
        readonly longTasksMs: readonly number[]
    }[] = []
    async function gesture(name: string, action: () => Promise<void>): Promise<void> {
        await page.evaluate(() => {
            const w = window as unknown as {
                __longTasks: number[]
                __inp: { label: string; ms: number }[]
            }
            w.__longTasks.length = 0
            w.__inp.length = 0
        })
        const started = await page.evaluate(() => performance.now())
        await action()
        const wallMs = (await page.evaluate(() => performance.now())) - started
        await page.waitForTimeout(400)
        const recorded = await page.evaluate(() => {
            const w = window as unknown as {
                __inp: { label: string; ms: number }[]
                __longTasks: number[]
            }
            return { inp: w.__inp, longTasks: w.__longTasks }
        })
        const inp = recorded.inp.at(-1)
        gestures.push({
            name,
            inpMs: inp === undefined ? -1 : Math.round(inp.ms * 100) / 100,
            wallMs: Math.round(wallMs * 100) / 100,
            longTasksMs: recorded.longTasks.map(value => Math.round(value * 100) / 100),
        })
    }
    await gesture('select first row checkbox', async () => {
        await page.getByRole('checkbox').first().click()
    })
    await gesture('deselect first row checkbox', async () => {
        await page.getByRole('checkbox').first().click()
    })
    await gesture('tab scheduled', async () => {
        await page
            .getByRole('tab', { name: /scheduled/i })
            .first()
            .click()
    })
    await page.waitForTimeout(2000)
    await gesture('tab all', async () => {
        await page.getByRole('tab', { name: /all/i }).first().click()
    })
    await page.waitForTimeout(2000)
    await gesture('type in queue search', async () => {
        const search = page.getByLabel(/search/i).first()
        await search.click()
        await search.pressSequentially('harbor', { delay: 10 })
    })

    await context.tracing.stop({ path: tracePath })
    console.log(
        JSON.stringify(
            { loadedRows, distinctRowsScrolled: seenRowKeys.size, gestures, tracePath },
            null,
            2
        )
    )
} finally {
    await browser.close()
}
