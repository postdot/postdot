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
    const issue = editor.draft.validationIssues.find(candidate => candidate.severity === 'error')
    if (issue === undefined) return null
    const fields = getTargetEditorFields(editor.profile.profile, locale, editor.draft.content)
    const field = validationField(fields, issue)
    const problem = field
        ? fieldValidationMessage(field, [issue], readTargetField(editor.draft.content, field.path))
        : typeof issue.message === 'string'
          ? issue.message
          : undefined
    if (problem === undefined || problem === '') return null
    // The label and the channel's rule, joined here: a translated template would only add a
    // second colon to the same sentence in every locale.
    return `${field?.label ?? editor.channel.name}: ${problem}`
}
