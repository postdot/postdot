/**
 * Evergreen repetition inputs for one publication, parsed and compared the
 * way the Studio panel does: a whole interval between 7 and 365 days, and an
 * optional whole run cap of at least 1 (empty means no maximum).
 */

export interface PublicationRecurrence {
    readonly intervalDays: number
    readonly maxRuns: number | null
    readonly runCount: number
    readonly active: boolean
}

export interface RecurrenceDraft {
    readonly enabled: boolean
    readonly intervalDays: string
    readonly maxRuns: string
}

export type RecurrenceParse =
    | {
          readonly ok: true
          readonly intervalDays: number | undefined
          readonly maxRuns: number | null | undefined
      }
    | { readonly ok: false; readonly error: 'interval' | 'maxRuns' }

function wholeNumber(value: string): number | null {
    if (!/^\d+$/.test(value.trim())) return null
    const parsed = Number(value)
    return Number.isSafeInteger(parsed) ? parsed : null
}

export function parseRecurrenceDraft(draft: RecurrenceDraft): RecurrenceParse {
    if (!draft.enabled) return { ok: true, intervalDays: undefined, maxRuns: undefined }
    const intervalDays = wholeNumber(draft.intervalDays)
    if (intervalDays === null || intervalDays < 7 || intervalDays > 365) {
        return { ok: false, error: 'interval' }
    }
    if (draft.maxRuns.trim() === '') return { ok: true, intervalDays, maxRuns: null }
    const maxRuns = wholeNumber(draft.maxRuns)
    if (maxRuns === null || maxRuns < 1) return { ok: false, error: 'maxRuns' }
    return { ok: true, intervalDays, maxRuns }
}

/** The panel's starting fields for a publication, recurrence or not. */
export function recurrenceDraftFor(
    recurrence: PublicationRecurrence | null | undefined
): RecurrenceDraft {
    return {
        enabled: recurrence?.active ?? false,
        intervalDays: String(recurrence?.intervalDays ?? 30),
        maxRuns: recurrence?.maxRuns == null ? '' : String(recurrence.maxRuns),
    }
}

/** Whether the edited fields differ from what the server already holds. */
export function recurrenceIsDirty(
    recurrence: PublicationRecurrence | null | undefined,
    draft: RecurrenceDraft
): boolean {
    const parsed = parseRecurrenceDraft(draft)
    if (!parsed.ok) return false
    if (draft.enabled !== (recurrence?.active ?? false)) return true
    if (!draft.enabled) return false
    return (
        parsed.intervalDays !== recurrence?.intervalDays ||
        (parsed.maxRuns ?? null) !== (recurrence?.maxRuns ?? null)
    )
}
