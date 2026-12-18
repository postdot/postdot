import { useCallback, useMemo, useState } from 'react'

/** The message each invalid control carries, keyed by the control's role in the form. */
export type ConnectionIssues<Field extends string> = Partial<Record<Field, string>>

/**
 * The issues a form keeps: only the controls that need attention, so a cleared
 * control leaves nothing behind and the same form reports every problem at once
 * (ADR-103 §1, audit H3).
 */
export function reportedIssues<Field extends string>(
    next: ConnectionIssues<Field>
): ConnectionIssues<Field> {
    const reported = Object.entries(next).filter(([, message]) => message !== undefined)
    return Object.fromEntries(reported) as ConnectionIssues<Field>
}

export function withoutIssue<Field extends string>(
    issues: ConnectionIssues<Field>,
    field: Field
): ConnectionIssues<Field> {
    if (issues[field] === undefined) return issues
    const next = { ...issues }
    delete next[field]
    return next
}

export function hasIssue<Field extends string>(
    issues: ConnectionIssues<Field>,
    field: Field
): boolean {
    return issues[field] !== undefined
}

/**
 * Connection forms report every control that needs attention at once, each
 * beside its own field. The attempt's own failure is a separate message,
 * because it belongs to the request rather than to a field.
 */
export function useConnectionIssues<Field extends string>() {
    const [issues, setIssues] = useState<ConnectionIssues<Field>>({})

    /** Publish what the form now knows; true when at least one field needs attention. */
    const report = useCallback((next: ConnectionIssues<Field>) => {
        const reported = reportedIssues(next)
        setIssues(reported)
        return Object.keys(reported).length > 0
    }, [])

    /** A field that changes is no longer the field the person was shown a problem on. */
    const clear = useCallback((field: Field) => {
        setIssues(current => withoutIssue(current, field))
    }, [])

    const reset = useCallback(() => setIssues({}), [])

    return useMemo(
        () => ({
            at: (field: Field) => issues[field],
            invalid: (field: Field) => hasIssue(issues, field),
            clear,
            report,
            reset,
        }),
        [clear, issues, report, reset]
    )
}
