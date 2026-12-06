import type { Locator, Page, PageScreenshotOptions, TestInfo } from '@playwright/test'

/**
 * Captures optional visual-review screenshots only when `POSTDOT_E2E_SCREENSHOTS=true`.
 * Failure screenshots are still captured automatically by `playwright.config.ts`
 * (`screenshot: 'only-on-failure'`).
 */
export async function captureEvidenceScreenshot(
    target: Page | Locator,
    testInfo: TestInfo,
    filename: string,
    options?: Omit<PageScreenshotOptions, 'path'>
): Promise<void> {
    if (process.env.POSTDOT_E2E_SCREENSHOTS !== 'true') return
    await target.screenshot({ ...options, path: testInfo.outputPath(filename) })
}

/**
 * Captures an optional visual-review screenshot at an explicit path only when
 * `POSTDOT_E2E_SCREENSHOTS=true`.
 */
export async function captureEvidencePath(
    target: Page | Locator,
    options: PageScreenshotOptions
): Promise<void> {
    if (process.env.POSTDOT_E2E_SCREENSHOTS !== 'true') return
    await target.screenshot(options)
}
