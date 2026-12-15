import {
    formatCivilDate,
    formatCivilTime,
    formatScheduledDateTime,
    timestampFromCivil,
    type CivilDateTime,
} from './dates'
import type { MobileLocale } from './i18n'
import type { BodyTextConstraint } from './text-constraints'

/**
 * Pure decisions for the composer toolbar and schedule pill, kept out of
 * the screen so the limits, the submit affordance and the summary text are
 * unit tested without a device. The screen only renders what these return.
 */

/**
 * Warning threshold for the character counter: within this many graphemes
 * of the tightest limit the counter warns, past the limit it errors.
 */
export const COUNTER_WARNING_REMAINING = 20

/** The grapheme limit every selected channel can hold, or null when no
 * selected channel carries a known limit. */
export function tightestChannelLimit(
    selectedIds: ReadonlySet<string>,
    constraints: ReadonlyMap<string, BodyTextConstraint | null>
): number | null {
    let tightest: number | null = null
    for (const channelId of selectedIds) {
        const limit = constraints.get(channelId)?.maxGraphemes ?? null
        if (limit === null) continue
        tightest = tightest === null ? limit : Math.min(tightest, limit)
    }
    return tightest
}

export type CharacterCounterState = 'ok' | 'warning' | 'over'

/** Counter state against the tightest selected limit. No limit always reads ok. */
export function characterCounterState(count: number, limit: number | null): CharacterCounterState {
    if (limit === null) return 'ok'
    if (count > limit) return 'over'
    if (limit - count <= COUNTER_WARNING_REMAINING) return 'warning'
    return 'ok'
}

export type ComposeAction = 'draft' | 'publish'

/**
 * The compact primary action of the sticky toolbar: scheduling makes the
 * primary button publish at the chosen time, and with no schedule chosen
 * the primary button saves a draft. The other path stays one tap away on
 * the quiet companion button, so publishing now is never more than a tap
 * from the draft path.
 */
export function composePrimaryAction(scheduled: boolean): ComposeAction {
    return scheduled ? 'publish' : 'draft'
}

/** The quiet companion action: always the opposite of the primary action. */
export function composeSecondaryAction(scheduled: boolean): ComposeAction {
    return composePrimaryAction(scheduled) === 'publish' ? 'draft' : 'publish'
}

/**
 * Whether the toolbar submit buttons are disabled: while work is in
 * flight, with no text, with no channel selected, or past the tightest
 * selected limit. The screen still guards every path in its submit
 * handler, so an enabled-looking state can never create an invalid post.
 */
export function composeSubmitDisabled(input: {
    readonly busy: boolean
    readonly graphemeCount: number
    readonly selectedCount: number
    readonly tightestLimit: number | null
}): boolean {
    if (input.busy) return true
    if (input.graphemeCount === 0) return true
    if (input.selectedCount === 0) return true
    return characterCounterState(input.graphemeCount, input.tightestLimit) === 'over'
}

/**
 * The schedule pill text for one wall-clock value in the project zone.
 * A wall-clock time that does not exist or happens twice still shows its
 * own parts, matching the picker labels.
 */
export function formatScheduleSummary(
    locale: MobileLocale,
    civil: CivilDateTime,
    projectTimeZone: string,
    viewerTimeZone?: string
): string {
    const parsed = timestampFromCivil(civil, projectTimeZone)
    if (typeof parsed === 'number') {
        return formatScheduledDateTime(locale, parsed, projectTimeZone, viewerTimeZone)
    }
    return `${formatCivilDate(locale, civil, projectTimeZone, viewerTimeZone)} ${formatCivilTime(locale, civil, projectTimeZone, viewerTimeZone)}`
}
