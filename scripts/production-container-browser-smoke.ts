// cspell:words pageerror requestfailed
import { chromium } from '@playwright/test'

/**
 * Real-browser smoke check against a running production container (#621
 * follow-up: the third post-mortem blind spot).
 *
 * The Playwright E2E suite runs against uncompiled Bun (dev/JIT mode), and
 * the container acceptance harness (`production-container-recovery.ts`)
 * historically only fetched URLs over HTTP. Neither proves that a real
 * browser can load Studio from the compiled AOT image: dynamic imports,
 * hydration, and the error boundary only exist once JavaScript runs. This
 * script opens the compiled deployment in headless Chromium and fails on
 * any uncaught page error, console error, HTTP 5xx response, failed
 * `/assets/*` load, or a rendered error boundary.
 *
 * Given credentials (or a bootstrap token on a fresh instance) it also
 * signs in, visits the dashboard and a lazy-loaded settings route, and
 * applies the same zero-tolerance assertions there. Without credentials it
 * still proves the anonymous sign-in/setup shell renders cleanly.
 *
 * Usage:
 *   bun run scripts/production-container-browser-smoke.ts --url http://127.0.0.1:3000
 *   POSTDOT_CONTAINER_BROWSER_URL=http://127.0.0.1:3000 \
 *   POSTDOT_CONTAINER_BROWSER_EMAIL=... POSTDOT_CONTAINER_BROWSER_PASSWORD=... \
 *   bun run scripts/production-container-browser-smoke.ts --require-auth
 */

/** Everything the browser observed during one smoke run. */
export interface BrowserSmokeReport {
    readonly pageErrors: readonly string[]
    readonly consoleErrors: readonly string[]
    readonly serverErrors: readonly { readonly url: string; readonly status: number }[]
    readonly failedAssets: readonly string[]
    readonly errorBoundaryVisible: boolean
    readonly shellRendered: boolean
    readonly visitedPaths: readonly string[]
}

export interface BrowserSmokeOptions {
    readonly baseUrl: string
    readonly email?: string
    readonly password?: string
    readonly name?: string
    readonly bootstrapToken?: string
    readonly requireAuth: boolean
}

/** The English copy of the root error boundary (`common_error_title`). */
export const errorBoundaryTitle = 'This page could not be loaded'

export function containsErrorBoundaryText(text: string): boolean {
    return text.includes(errorBoundaryTitle)
}

export function isAssetPathname(pathname: string): boolean {
    return pathname.startsWith('/assets/')
}

/** The failure lines for a report; empty means the smoke passed. */
export function browserSmokeFailures(report: BrowserSmokeReport): string[] {
    const failures: string[] = []
    for (const error of report.pageErrors) failures.push(`pageerror: ${error}`)
    for (const error of report.consoleErrors) failures.push(`console.error: ${error}`)
    for (const error of report.serverErrors)
        failures.push(`HTTP ${error.status} response: ${error.url}`)
    for (const asset of report.failedAssets) failures.push(`failed asset load: ${asset}`)
    if (report.errorBoundaryVisible) failures.push('Studio error boundary is visible')
    if (!report.shellRendered) failures.push('Studio shell did not render')
    return failures
}

export function parseBrowserSmokeOptions(
    argv: readonly string[],
    env: Readonly<Record<string, string | undefined>>
): BrowserSmokeOptions {
    const flag = (name: string): string | undefined => {
        const index = argv.indexOf(name)
        return index >= 0 ? argv[index + 1] : undefined
    }
    const baseUrl = flag('--url') ?? env.POSTDOT_CONTAINER_BROWSER_URL ?? 'http://127.0.0.1:3000'
    // Throws on a malformed URL so a typo fails before a browser launches.
    new URL(baseUrl)
    return {
        baseUrl: baseUrl.replace(/\/$/, ''),
        email: flag('--email') ?? env.POSTDOT_CONTAINER_BROWSER_EMAIL,
        password: flag('--password') ?? env.POSTDOT_CONTAINER_BROWSER_PASSWORD,
        name: flag('--name') ?? env.POSTDOT_CONTAINER_BROWSER_NAME,
        bootstrapToken: flag('--bootstrap-token') ?? env.POSTDOT_CONTAINER_BROWSER_BOOTSTRAP_TOKEN,
        requireAuth: argv.includes('--require-auth'),
    }
}

const navigationTimeoutMs = 15_000
const settleMs = 250
const lazyRoutePath = '/dashboard/settings'

export async function runBrowserSmoke(options: BrowserSmokeOptions): Promise<BrowserSmokeReport> {
    const pageErrors: string[] = []
    const consoleErrors: string[] = []
    const serverErrors: { url: string; status: number }[] = []
    const failedAssets: string[] = []
    const visitedPaths: string[] = []
    let errorBoundaryVisible = false
    let shellRendered = false

    const browser = await chromium.launch({ args: ['--disable-gpu'] })
    try {
        const page = await browser.newPage()
        page.on('pageerror', error => pageErrors.push(error.message))
        page.on('console', message => {
            if (message.type() === 'error') consoleErrors.push(message.text())
        })
        page.on('response', response => {
            const url = response.url()
            const status = response.status()
            if (status >= 500) serverErrors.push({ url, status })
            else if (status >= 400 && isAssetPathname(new URL(url).pathname))
                failedAssets.push(`${url} (HTTP ${status})`)
        })
        page.on('requestfailed', request => {
            const url = request.url()
            if (isAssetPathname(new URL(url).pathname))
                failedAssets.push(`${url} (${request.failure()?.errorText ?? 'request failed'})`)
        })

        async function visit(path: string): Promise<void> {
            await page.goto(`${options.baseUrl}${path}`, {
                waitUntil: 'load',
                timeout: navigationTimeoutMs,
            })
            await page.waitForTimeout(settleMs)
            visitedPaths.push(new URL(page.url()).pathname)
            const shell = await page.evaluate(() => {
                const root = document.querySelector('#root')
                const text = document.body?.innerText ?? ''
                return {
                    rootChildCount: root?.childElementCount ?? 0,
                    textLength: text.trim().length,
                    hasHeadingOrForm: document.querySelector('h1, form') !== null,
                    text,
                }
            })
            if (containsErrorBoundaryText(shell.text)) errorBoundaryVisible = true
            if (shell.rootChildCount > 0 && shell.textLength > 0 && shell.hasHeadingOrForm)
                shellRendered = true
        }

        const credentials = options.email !== undefined && options.password !== undefined
        if (options.requireAuth && !credentials && options.bootstrapToken === undefined) {
            throw new Error(
                'Browser smoke requires --require-auth credentials or a bootstrap token; none were provided.'
            )
        }

        await visit('/login')

        if (options.bootstrapToken !== undefined) {
            // Fresh instance: complete setup in the browser, exactly as an
            // operator would. On a claimed instance /setup redirects to
            // /login and no name field appears, so fall through to sign-in.
            await visit('/setup')
            const nameField = page.getByLabel('Name', { exact: true })
            if (await nameField.isVisible().catch(() => false)) {
                await nameField.fill(options.name ?? 'Container smoke operator')
                await page.getByLabel('Email', { exact: true }).fill(options.email ?? '')
                await page.getByLabel('Password', { exact: true }).fill(options.password ?? '')
                const tokenField = page.getByLabel('Bootstrap token', { exact: true })
                if (await tokenField.isVisible().catch(() => false))
                    await tokenField.fill(options.bootstrapToken)
                await page.locator('button[type="submit"]').click()
                // Studio uses TanStack Router client-side navigation (no browser "load" event).
                await page.waitForURL(/\/dashboard/, {
                    timeout: navigationTimeoutMs,
                    waitUntil: 'commit',
                })
                await page
                    .waitForLoadState('networkidle', { timeout: navigationTimeoutMs })
                    .catch(() => {})
                visitedPaths.push(new URL(page.url()).pathname)
            }
        }

        if (credentials && !page.url().includes('/dashboard')) {
            await page.getByLabel('Email', { exact: true }).fill(options.email!)
            await page.getByLabel('Password', { exact: true }).fill(options.password!)
            await page.locator('button[type="submit"]').click()
            // Studio uses TanStack Router client-side navigation (no browser "load" event).
            try {
                await page.waitForURL(/\/dashboard/, {
                    timeout: navigationTimeoutMs,
                    waitUntil: 'commit',
                })
            } catch (error) {
                throw new Error(
                    `Sign-in did not reach /dashboard (stayed at ${page.url()}; serverErrors=${JSON.stringify(serverErrors)}; consoleErrors=${JSON.stringify(consoleErrors)}; pageErrors=${JSON.stringify(pageErrors)}): ${error instanceof Error ? error.message : String(error)}`
                )
            }
            await page
                .waitForLoadState('networkidle', { timeout: navigationTimeoutMs })
                .catch(() => {})
            visitedPaths.push(new URL(page.url()).pathname)
        }

        if (page.url().includes('/dashboard')) {
            // A lazy-loaded route proves dynamic chunks and hydration on the
            // compiled image, not only the entry shell.
            await visit(lazyRoutePath)
            await visit('/dashboard')
        }
    } finally {
        await browser.close()
    }

    return {
        pageErrors,
        consoleErrors,
        serverErrors,
        failedAssets,
        errorBoundaryVisible,
        shellRendered,
        visitedPaths,
    }
}

if (import.meta.main) {
    const options = parseBrowserSmokeOptions(process.argv.slice(2), process.env)
    const report = await runBrowserSmoke(options)
    const failures = browserSmokeFailures(report)
    if (failures.length > 0) {
        console.error(
            `Production container browser smoke failed (${options.baseUrl}):\n${failures
                .map(failure => `  - ${failure}`)
                .join('\n')}`
        )
        process.exit(1)
    }
    console.log(
        `Production container browser smoke passed (${options.baseUrl}); visited ${report.visitedPaths.join(', ')} with no page errors, console errors, 5xx responses, failed assets, or error boundary.`
    )
}
