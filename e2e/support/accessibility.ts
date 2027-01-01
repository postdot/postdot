import { createRequire } from 'node:module'

import PlaywrightAxeBuilder from '@axe-core/playwright'
import { expect, type Page } from '@playwright/test'

let cachedAxeSource: string | undefined

function readAxeSource(): string {
    if (cachedAxeSource !== undefined) return cachedAxeSource
    const localRequire = createRequire(import.meta.url)
    const playwrightAxeRequire = createRequire(localRequire.resolve('@axe-core/playwright'))
    const axe = playwrightAxeRequire('axe-core') as { source: string }
    cachedAxeSource = axe.source
    return cachedAxeSource
}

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

/**
 * Controls of one row share one height (DESIGN.md): a field next to a button that is shorter or
 * taller reads as a mistake, and no reviewer sees them all. Checked with every audit.
 */
function unevenRows(): string[] {
    const fields =
        'input:not([type=checkbox], [type=radio], [type=file], [type=hidden], [type=range], [type=color]), [data-slot=select-trigger]'
    // A field may be drawn by the box around it, which also holds its small buttons.
    const drawn = (element: Element) => {
        const around = element.parentElement
        const bare = (node: Element) => getComputedStyle(node).borderTopWidth === '0px'
        return element.tagName === 'INPUT' && around !== null && bare(element) && !bare(around)
            ? around
            : element
    }
    const found = new Set<string>()
    for (const field of document.querySelectorAll(fields)) {
        const box = drawn(field)
        const size = box.getBoundingClientRect()
        if (size.width === 0 || size.height < 16) continue
        const row = box.parentElement
        if (row === null || !getComputedStyle(row).display.includes('flex')) continue
        for (const other of row.children) {
            const control = other.matches(`${fields}, [data-slot=button]`) ? drawn(other) : null
            if (control === null || control === box) continue
            const next = control.getBoundingClientRect()
            const shared = Math.min(size.bottom, next.bottom) - Math.max(size.top, next.top)
            if (next.width > 0 && shared > 12 && Math.abs(next.height - size.height) > 1)
                found.add(
                    `${Math.round(size.height)} px "${field.getAttribute('aria-label') ?? field.id}" beside ${Math.round(next.height)} px "${(control.getAttribute('aria-label') ?? control.textContent ?? '').trim().slice(0, 40)}"`
                )
        }
    }
    return [...found]
}

type BuilderOptions = ConstructorParameters<typeof PlaywrightAxeBuilder>[0]
type IncludeSelector = Parameters<PlaywrightAxeBuilder['include']>[0]
type ExcludeSelector = Parameters<PlaywrightAxeBuilder['exclude']>[0]
type RunOptions = Parameters<PlaywrightAxeBuilder['options']>[0]

/**
 * The axe builder every spec uses: it audits only once animations have settled.
 *
 * For single-frame pages (the entire Postdot Studio SPA), it injects `axe-core` once per
 * document and runs `axe.run()` directly instead of `@axe-core/playwright`'s multi-frame
 * `runPartial` + blank-tab `finishRun` cycle, which otherwise opens a new Chromium page and
 * parses the 500 KB `axe-core` bundle twice on every `analyze()` call. Multi-frame pages
 * fall back to the upstream implementation.
 */
export class AxeBuilder extends PlaywrightAxeBuilder {
    private readonly settledPage: Page
    private readonly customAxeSource: string | undefined
    private readonly trackedIncludes: IncludeSelector[] = []
    private readonly trackedExcludes: ExcludeSelector[] = []
    private trackedOptions: RunOptions = {}

    constructor(options: BuilderOptions) {
        super(options)
        this.settledPage = options.page
        this.customAxeSource = options.axeSource
    }

    override include(selector: IncludeSelector): this {
        this.trackedIncludes.push(selector)
        return super.include(selector)
    }

    override exclude(selector: ExcludeSelector): this {
        this.trackedExcludes.push(selector)
        return super.exclude(selector)
    }

    override options(options: RunOptions): this {
        this.trackedOptions = options
        return super.options(options)
    }

    override withRules(rules: string | string[]): this {
        const list = Array.isArray(rules) ? rules : [rules]
        this.trackedOptions = {
            ...this.trackedOptions,
            runOnly: { type: 'rule', values: list },
        }
        return super.withRules(rules)
    }

    override withTags(tags: string | string[]): this {
        const list = Array.isArray(tags) ? tags : [tags]
        this.trackedOptions = {
            ...this.trackedOptions,
            runOnly: { type: 'tag', values: list },
        }
        return super.withTags(tags)
    }

    override disableRules(rules: string | string[]): this {
        const list = Array.isArray(rules) ? rules : [rules]
        const disabled: Record<string, { enabled: false }> = {}
        for (const rule of list) disabled[rule] = { enabled: false }
        this.trackedOptions = { ...this.trackedOptions, rules: disabled }
        return super.disableRules(rules)
    }

    override async analyze(): ReturnType<PlaywrightAxeBuilder['analyze']> {
        await waitForSettledAnimations(this.settledPage)
        if (this.customAxeSource !== undefined || this.settledPage.frames().length > 1) {
            return super.analyze()
        }

        const alreadyInjected = await this.settledPage.evaluate(
            () => typeof (window as unknown as { axe?: { run?: unknown } }).axe?.run === 'function'
        )
        if (!alreadyInjected) {
            await this.settledPage.evaluate(readAxeSource())
            await this.settledPage.evaluate(() => {
                const axe = (
                    window as unknown as {
                        axe: { configure: (config: Record<string, unknown>) => void }
                    }
                ).axe
                axe.configure({
                    allowedOrigins: ['<same_origin>'],
                    branding: { application: 'playwright' },
                })
            })
        }

        const context =
            this.trackedIncludes.length === 0 && this.trackedExcludes.length === 0
                ? undefined
                : {
                      ...(this.trackedIncludes.length > 0 ? { include: this.trackedIncludes } : {}),
                      ...(this.trackedExcludes.length > 0 ? { exclude: this.trackedExcludes } : {}),
                  }
        const outcome = await this.settledPage.evaluate(
            async ({ context: axeContext, options }) => {
                const axe = (
                    window as unknown as {
                        axe: {
                            run: (context: unknown, options: unknown) => Promise<unknown>
                        }
                    }
                ).axe
                try {
                    return { error: null, results: await axe.run(axeContext ?? document, options) }
                } catch (error) {
                    return {
                        error: error instanceof Error ? error.message : String(error),
                        results: null,
                    }
                }
            },
            { context, options: this.trackedOptions }
        )
        if (outcome.error !== null) throw new Error(outcome.error)
        expect(await this.settledPage.evaluate(unevenRows), 'controls of uneven height').toEqual([])
        return outcome.results as Awaited<ReturnType<PlaywrightAxeBuilder['analyze']>>
    }
}

export default AxeBuilder

/**
 * Asserts the page has no accessibility violations, naming the rules that failed. A rule id
 * with its first target is what a triage needs; the deep diff of forty node objects is not.
 */
export async function expectNoAccessibilityViolations(page: Page): Promise<void> {
    const { violations } = await new AxeBuilder({ page }).analyze()
    expect(
        violations.map(
            violation =>
                `${violation.id} (${violation.nodes.length} node(s)) at ${String(
                    violation.nodes[0]?.target ?? 'an unnamed target'
                )}`
        )
    ).toEqual([])
}
