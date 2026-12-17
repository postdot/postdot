/**
 * The rule a personal notification setup obeys before Studio asks the server anything. It sits
 * here, out of the components, so the form states it beside the field and a test can prove it
 * without a browser (ADR-103 §1). The server keeps its own validation, which a hand-written
 * request still meets.
 */

import type { PersonalChannelDescriptor } from '@/providers/ntfy/personal-channel'

export interface PersonalChannelValues {
    readonly [key: string]: string
}

/**
 * The required fields an incomplete setup leaves blank, keyed by field and in form order.
 * A stored secret counts as filled: the input shows it is kept, not missing.
 */
export function requiredChannelFieldErrors(
    descriptor: PersonalChannelDescriptor,
    values: PersonalChannelValues,
    storedSecret: boolean
): Record<string, string> {
    const errors: Record<string, string> = {}
    for (const field of descriptor.fields) {
        if (field.requiredMessage === undefined) continue
        if ((values[field.key] ?? '').trim().length > 0) continue
        if (field.secret === true && storedSecret) continue
        errors[field.key] = field.requiredMessage()
    }
    return errors
}
