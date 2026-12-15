import { FieldError } from '@postdot/ui/components/field'

/**
 * One control's own message, drawn under that control rather than once at the
 * foot of the form (ADR-103 §1, audit H3). The field keeps its help text, so a
 * person never loses the instruction that says what the control wants.
 */
export function ConnectionFieldError({
    id,
    message,
}: {
    readonly id: string
    readonly message: string | undefined
}) {
    return message === undefined ? null : <FieldError id={id}>{message}</FieldError>
}

/**
 * What a control declares about itself: its own problem when it has one, its
 * help text otherwise. Exactly one of the two is announced; a field without
 * help text announces only its problem.
 */
export function connectionFieldLink(
    message: string | undefined,
    helpId: string | undefined,
    errorId: string
) {
    const describedBy = message === undefined ? helpId : errorId
    return {
        ...(describedBy === undefined ? {} : { 'aria-describedby': describedBy }),
        'aria-invalid': message === undefined ? undefined : true,
    }
}
