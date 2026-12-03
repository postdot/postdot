import PlaywrightAxeBuilder from '@axe-core/playwright'
import type { Page } from '@playwright/test'

/**
 * Waits until every finite animation and transition in the page has finished, so an audit
 * never measures colors mid-fade (an opening dialog, a theme switch). Infinite animations,
 * such as spinners, are ignored, and animations that start while waiting are awaited too.
 * The wait is bounded: a page that does not advance its animations (a background tab) is
 * audited after the deadline rather than hanging the test.
 */
export async function waitForSettledAnimations(page: Page, deadlineMs = 2_000) {
    await page.evaluate(async deadline => {
        const end = performance.now() + deadline
        const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))
        while (performance.now() < end) {
            const running = document
                .getAnimations()
                .filter(
                    animation =>
                        animation.playState === 'running' &&
                        animation.effect?.getComputedTiming().endTime !== Infinity
                )
            if (running.length === 0) return
            await Promise.race([
                Promise.all(running.map(animation => animation.finished.catch(() => undefined))),
                sleep(Math.max(0, end - performance.now())),
            ])
            await sleep(16)
        }
    }, deadlineMs)
}

/** The axe builder every spec uses: it audits only once animations have settled. */
export class AxeBuilder extends PlaywrightAxeBuilder {
    private readonly settledPage: Page

    constructor(options: ConstructorParameters<typeof PlaywrightAxeBuilder>[0]) {
        super(options)
        this.settledPage = options.page
    }

    override async analyze(): ReturnType<PlaywrightAxeBuilder['analyze']> {
        await waitForSettledAnimations(this.settledPage)
        return super.analyze()
    }
}

export default AxeBuilder
