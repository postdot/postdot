/**
 * When a published post's engagement is worth reading again.
 *
 * Platform numbers move fast in the first hours and settle afterwards, so a flat interval
 * either burns quota on old posts or misses the first wave. The ladder reads a post at
 * 1 hour, 6 hours, 24 hours, 3 days, 7 days and 30 days after it went out, then stops:
 * the checks are front-loaded where the curve moves and sparse where it is flat.
 *
 * The ladder is absolute from the publish instant, not relative to the last read, so a
 * server that was down for a day does not silently skip the 24-hour reading: it takes it
 * late, once, instead of re-reading a post on every tick.
 */

const hourMs = 60 * 60 * 1000

/** Hours after publish at which a post is read again. */
export const defaultAnalyticsCollectionStepsHours = [1, 6, 24, 72, 168, 720] as const

export const minimumAnalyticsCollectionStepHours = 1
export const maximumAnalyticsCollectionStepHours = 24 * 365

/** A collection may land a little before its step; nearer than this is a duplicate. */
export const analyticsCollectionToleranceMs = 10 * 60 * 1000

export interface AnalyticsCollectionSettings {
    /** Off stops scheduled collection everywhere; a manual refresh still works. */
    readonly enabled: boolean
    readonly stepsHours: readonly number[]
}

export const defaultAnalyticsCollectionSettings: AnalyticsCollectionSettings = {
    enabled: true,
    stepsHours: defaultAnalyticsCollectionStepsHours,
}

/** Keeps a saved ladder usable: whole hours, ascending, inside the allowed range. */
export function normalizeAnalyticsCollectionStepsHours(
    steps: readonly number[]
): readonly number[] {
    const cleaned = [
        ...new Set(
            steps
                .filter(step => Number.isFinite(step))
                .map(step => Math.trunc(step))
                .filter(
                    step =>
                        step >= minimumAnalyticsCollectionStepHours &&
                        step <= maximumAnalyticsCollectionStepHours
                )
        ),
    ].sort((left, right) => left - right)
    return cleaned.length > 0 ? cleaned : [...defaultAnalyticsCollectionStepsHours]
}

export interface AnalyticsCollectionDueInput {
    readonly publishedAt: number
    /** When the post was last read, or null when it never was. */
    readonly lastCollectedAt: number | null
    readonly now: number
    readonly stepsHours?: readonly number[]
}

/**
 * Whether a published post is due, and the instant of the step that made it due. The last
 * step is the end of the ladder: past it the post is no longer scheduled at all, so a
 * background run cannot keep re-reading an old post forever.
 */
export function analyticsCollectionDueAt(
    input: AnalyticsCollectionDueInput
): number | null {
    const steps = normalizeAnalyticsCollectionStepsHours(
        input.stepsHours ?? defaultAnalyticsCollectionStepsHours
    )
    if (input.now < input.publishedAt) return null
    const collected = input.lastCollectedAt
    for (const step of steps) {
        const stepAt = input.publishedAt + step * hourMs
        if (stepAt > input.now) return null
        // A read that already happened at or after this step (allowing a run that fired a
        // few minutes early) covers it, so the post waits for the next step.
        if (collected !== null && collected >= stepAt - analyticsCollectionToleranceMs) {
            continue
        }
        return stepAt
    }
    // Every step of the ladder was taken: the post is no longer scheduled.
    return null
}

export function isAnalyticsCollectionDue(input: AnalyticsCollectionDueInput): boolean {
    return analyticsCollectionDueAt(input) !== null
}

/**
 * The next instant this post becomes due again, or null when the ladder is finished.
 * Used to schedule the background run without polling every publication.
 */
export function nextAnalyticsCollectionAt(
    input: AnalyticsCollectionDueInput
): number | null {
    const steps = normalizeAnalyticsCollectionStepsHours(
        input.stepsHours ?? defaultAnalyticsCollectionStepsHours
    )
    const collected = input.lastCollectedAt
    for (const step of steps) {
        const stepAt = input.publishedAt + step * hourMs
        if (collected !== null && collected >= stepAt - analyticsCollectionToleranceMs) {
            continue
        }
        return stepAt
    }
    return null
}

/** How many ladder steps a post still has ahead of it, for a dry-run report. */
export function remainingAnalyticsCollectionSteps(input: {
    readonly publishedAt: number
    readonly lastCollectedAt: number | null
    readonly stepsHours?: readonly number[]
}): number {
    const steps = normalizeAnalyticsCollectionStepsHours(
        input.stepsHours ?? defaultAnalyticsCollectionStepsHours
    )
    const collected = input.lastCollectedAt
    return steps.filter(
        step =>
            collected === null ||
            collected < input.publishedAt + step * hourMs - analyticsCollectionToleranceMs
    ).length
}
