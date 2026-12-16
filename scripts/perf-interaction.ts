import { chromium } from '@playwright/test'

/**
 * INP-like interaction measure for the Studio queue at 1,000 visible rows
 * (server-performance-2026-12-16). Signs in, opens the project queue, scrolls
 * until 1,000 rows are loaded, then times tab switches from the click to the
 * second painted frame after it, and records long tasks and a Playwright
 * trace. Requires a running installation seeded by perf-seed.ts (see the
 * benchmark record for the exact server setup) plus a signed-in user granted
 * the project.
 *
 * Env: PERF_BASE_URL, PERF_EMAIL, PERF_PASSWORD, PERF_PROJECT_ID,
 * PERF_TRACE_PATH (default /tmp/perf-queue-trace.zip), PERF_TARGET_ROWS
 * (default 1000).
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

const browser = await chromium.launch({ args: ['--disable-gpu'] })
const context = await browser.newContext()
await context.tracing.start({ screenshots: true, snapshots: true })
const page = await context.newPage()
await page.addInitScript(() => {
    const windowWithTasks = window as unknown as { __longTasks: number[] }
    windowWithTasks.__longTasks = []
    new PerformanceObserver(list => {
        for (const entry of list.getEntries()) windowWithTasks.__longTasks.push(entry.duration)
        // cspell:disable-next-line
    }).observe({ entryTypes: ['longtask'] })
})

try {
    await page.goto(`${baseUrl}/login`)
    await page.getByRole('textbox', { name: /email/i }).fill(email)
    await page.getByRole('textbox', { name: /password/i }).fill(password)
    await page.getByRole('button', { name: 'Sign in', exact: true }).click()
    await page.waitForURL(/dashboard/, { timeout: 30_000 })
    await page.goto(`${baseUrl}/dashboard/projects/${projectId}/queue`)
    await page.waitForSelector('[data-queue-agenda]', { timeout: 60_000 })

    // Per-channel view renders one row per publication; the footer button
    // loads the next 100-publication page.
    await page
        .getByRole('button', { name: /per channel/i })
        .first()
        .click()
    await page.waitForTimeout(300)
    const agendaRows = page.locator('[data-queue-agenda] li')
    const loadMore = page.getByRole('button', { name: /load more/i }).first()
    for (let attempt = 0; attempt < 40; attempt += 1) {
        if ((await agendaRows.count()) >= targetRows) break
        if ((await loadMore.count()) === 0) break
        await loadMore.click()
        await page.waitForTimeout(250)
    }
    const visibleRows = await agendaRows.count()

    const interactions: { readonly name: string; readonly ms: number }[] = []
    async function timed(name: string, action: () => Promise<void>): Promise<void> {
        const started = await page.evaluate(() => performance.now())
        await action()
        const elapsed = await page.evaluate(
            startedAt =>
                new Promise<number>(resolve => {
                    requestAnimationFrame(() =>
                        requestAnimationFrame(() => resolve(performance.now() - startedAt))
                    )
                }),
            started
        )
        interactions.push({ name, ms: Math.round(elapsed * 100) / 100 })
    }

    for (const tabName of [/scheduled/i, /drafts?/i, /published/i, /all/i]) {
        await timed(`tab ${String(tabName)}`, async () => {
            const tab = page.getByRole('tab', { name: tabName }).first()
            await tab.click()
            await page.waitForTimeout(150)
        })
    }
    await timed('select first row checkbox', async () => {
        await page.getByRole('checkbox').first().click()
        await page.waitForTimeout(150)
    })
    await timed('type in queue search', async () => {
        const search = page.getByLabel(/search/i).first()
        await search.click()
        await search.pressSequentially('harbor', { delay: 10 })
        await page.waitForTimeout(150)
    })

    const longTasks = await page.evaluate(
        () => (window as unknown as { __longTasks: number[] }).__longTasks
    )
    await context.tracing.stop({ path: tracePath })
    console.log(
        JSON.stringify(
            {
                visibleRows,
                interactions,
                longTaskCount: longTasks.length,
                longTasksMs: longTasks.map(value => Math.round(value * 100) / 100),
                tracePath,
            },
            null,
            2
        )
    )
} finally {
    await browser.close()
}
