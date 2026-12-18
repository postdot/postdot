import { formatMessageNumber } from '@/lib/message-number'
import * as m from '@/paraglide/messages.js'
import { providerRegistry } from '@/providers/registry'

import type { TargetEditorField } from './target-editor'

// Match pointer boundaries so /media/0 belongs to /media, but /titleExtra does not.
export function validationField(
    fields: readonly TargetEditorField[],
    issue: Readonly<Record<string, unknown>>
): TargetEditorField | undefined {
    if (typeof issue.path !== 'string' || issue.path === '') return undefined
    const path = issue.path
    return fields
        .filter(field => path === field.path || path.startsWith(`${field.path}/`))
        .sort((left, right) => right.path.length - left.path.length)[0]
}

/**
 * The sentence a field's own rule broke, said in the person's words (ADR-103 §1). A refusal
 * names the field it is about, so this is the one place every surface reads it from: the
 * field control under the value, and the message an apply failure shows beside the channel.
 */
export function fieldValidationMessage(
    field: TargetEditorField,
    issues: readonly Record<string, unknown>[],
    value: unknown
): string | undefined {
    const issue = issues[0]
    if (issue === undefined) return undefined
    if (
        issue.code === 'schema.required' ||
        (issue.code === 'schema.minLength' && (value === undefined || value === ''))
    )
        return m.editor_field_required({ field: field.label })
    if (issue.code === 'schema.minLength' && field.minLength !== null)
        return m.editor_field_min_length({ count: formatMessageNumber(field.minLength) })
    if (issue.code === 'schema.maxLength' && field.maxLength !== null)
        return m.editor_field_max_length({ count: formatMessageNumber(field.maxLength) })
    if (issue.code === 'schema.minItems' && field.minItems !== null)
        // A plural message selects and formats the count itself, so it takes the number raw.
        return m.editor_field_min_items({ count: field.minItems })
    if (issue.code === 'schema.maxItems' && field.maxItems !== null)
        return m.editor_field_max_items({ count: field.maxItems })
    if (issue.code === 'schema.minimum' && field.minimum !== null)
        return m.editor_field_minimum({ count: formatMessageNumber(field.minimum) })
    if (typeof issue.code === 'string') {
        const provider = providerRegistry.get(issue.code.split('.')[0])
        const message = provider?.validationMessages?.[issue.code]
        if (message) return message()
    }
    return m.editor_field_invalid()
}
