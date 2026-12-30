import { validateTargetFields } from '@postdot/core'

import type { PublicationEditorState } from '@/lib/api'
import { getTargetEditorFields, readTargetField } from '@/lib/target-editor'
import { fieldValidationMessage, validationField } from '@/lib/target-validation'
import type { Locale } from '@/paraglide/runtime.js'

/**
 * The refusal a channel version's own rules make, said beside the field it is about
 * (ADR-103 §1): "Visibility: Choose public, unlisted or followers-only visibility…".
 *
 * The server refuses an apply with the same words whether a text, a media count or an option
 * is at fault, so the generic sentence left the person guessing which value to change. The
 * version's own draft names the field; this reads that name, then the channel's rule for it.
 */
export function channelValidationRefusal(
    editor: PublicationEditorState,
    locale?: Locale
): string | null {
    const { content, validationIssues } = editor.draft
    const errors = validationIssues.filter(candidate => candidate.severity === 'error')
    const [first] = errors
    if (first === undefined) return null
    const { profile } = editor.profile
    const fields = getTargetEditorFields(profile, locale, content)
    // What misses is reported once for the whole version: the fields themselves say which ones.
    const issue =
        errors.find(candidate => validationField(fields, candidate) !== undefined) ??
        validateTargetFields(profile, content, fields).find(({ field }) => field !== undefined) ??
        first
    const field = validationField(fields, { path: issue.path })
    const problem = field
        ? fieldValidationMessage(field, [{ ...issue }], readTargetField(content, field.path))
        : // Written for programs: only a provider's own rule reads as a sentence.
          typeof issue.message === 'string' && !String(issue.code).startsWith('schema.')
          ? issue.message
          : undefined
    if (problem === undefined || problem === '') return null
    // "Enter Title." names its field already.
    if (field !== undefined && issue.code === 'schema.required') return problem
    // The label and the channel's rule, joined here: a translated template would only add a
    // second colon to the same sentence in every locale.
    return `${field?.label ?? editor.channel.name}: ${problem}`
}
