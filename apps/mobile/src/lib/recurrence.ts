/** The recurrence block of an editor publication, as the sheet reads it. */
export interface PublicationRecurrence {
    readonly cadence:
        | { readonly kind: 'interval'; readonly intervalDays: number }
        | { readonly kind: 'weekday'; readonly weekday: number; readonly time: string }
    readonly maxRuns: number | null
    readonly endsAt: number | null
    readonly paused: boolean
    readonly runCount: number
    readonly active: boolean
}

export interface RecurrenceDraft {
    readonly enabled: boolean
    readonly intervalDays: string
    readonly maxRuns: string
    readonly paused: boolean
}

export type ParsedRecurrenceDraft =
    | {
          readonly ok: true
          readonly intervalDays?: number
          readonly maxRuns?: number | null
          readonly paused: boolean
      }
    | { readonly ok: false; readonly error: 'interval' | 'maxRuns' }

function recurrenceDraftForImplementation(
    recurrence: PublicationRecurrence | null | undefined
): RecurrenceDraft {
    return {
        enabled: recurrence?.active ?? false,
        intervalDays:
            recurrence?.cadence.kind === 'interval'
                ? String(recurrence.cadence.intervalDays)
                : '30',
        maxRuns: recurrence?.maxRuns == null ? '' : String(recurrence.maxRuns),
        paused: recurrence?.paused ?? false,
    }
}

export function recurrenceDraftFor(
    recurrence: PublicationRecurrence | null | undefined
): RecurrenceDraft {
    return recurrenceDraftForImplementation(recurrence)
}

function parseWholeNumber(value: string): number | null {
    if (!/^\d+$/.test(value.trim())) return null
    const parsed = Number(value)
    return Number.isSafeInteger(parsed) ? parsed : null
}

export function parseRecurrenceDraft(
    draft: RecurrenceDraft,
    cadenceKind: 'interval' | 'weekday' = 'interval'
): ParsedRecurrenceDraft {
    if (!draft.enabled) return { ok: true, paused: draft.paused }
    const maxRuns = draft.maxRuns.trim() === '' ? null : parseWholeNumber(draft.maxRuns)
    if (cadenceKind === 'weekday') {
        // The phone does not edit the weekly slot; pause and the run cap still apply.
        if (draft.maxRuns.trim() !== '' && (maxRuns === null || maxRuns < 1)) {
            return { ok: false, error: 'maxRuns' }
        }
        return { ok: true, maxRuns, paused: draft.paused }
    }
    const intervalDays = parseWholeNumber(draft.intervalDays)
    if (intervalDays === null || intervalDays < 7 || intervalDays > 365) {
        return { ok: false, error: 'interval' }
    }
    if (draft.maxRuns.trim() !== '' && (maxRuns === null || maxRuns < 1)) {
        return { ok: false, error: 'maxRuns' }
    }
    return { ok: true, intervalDays, maxRuns, paused: draft.paused }
}

/**
 * Whether the stored repetition must stay on in the panel: a saved scheduled
 * occurrence that is paused cannot have its recurrence switched off, because
 * clearing the pause would release the slot with no resume recompute. The
 * person resumes first (which recomputes the slot) or cancels the occurrence.
 * Drafts and terminal states deliver nothing here, so they stay switchable.
 * Mirrors the Studio panel's condition.
 */
export function recurrenceRepeatDisabled(
    state: string,
    recurrence: PublicationRecurrence | null | undefined
): boolean {
    return state === 'scheduled' && recurrence?.active === true && recurrence.paused === true
}

export function recurrenceIsDirty(
    recurrence: PublicationRecurrence | null | undefined,
    draft: RecurrenceDraft
): boolean {
    if (draft.enabled !== (recurrence?.active ?? false)) return true
    if (!draft.enabled) return false
    if (draft.paused !== (recurrence?.paused ?? false)) return true
    if (recurrence?.cadence.kind === 'weekday') {
        // Only pause (and the cap) can change here; the slot itself is kept.
        const parsedMaxRuns = draft.maxRuns.trim() === '' ? null : parseWholeNumber(draft.maxRuns)
        return parsedMaxRuns !== (recurrence.maxRuns ?? null)
    }
    const parsed = parseRecurrenceDraft(draft)
    if (!parsed.ok) return true
    return (
        parsed.intervalDays !==
            (recurrence?.cadence.kind === 'interval' ? recurrence.cadence.intervalDays : null) ||
        parsed.maxRuns !== (recurrence?.maxRuns ?? null)
    )
}

/** The localized long name of a JavaScript weekday (0 Sunday to 6 Saturday). */
export function recurrenceWeekdayName(weekday: number, locale: string): string {
    const monday = Date.UTC(2024, 0, 1)
    const offset = (weekday + 6) % 7
    return new Intl.DateTimeFormat(locale, { weekday: 'long', timeZone: 'UTC' }).format(
        monday + offset * 86_400_000
    )
}
