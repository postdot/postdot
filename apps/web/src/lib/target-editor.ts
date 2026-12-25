import {
    collectTargetEditorFields,
    decodeTargetEnumValue,
    encodeTargetEnumValue,
    readTargetField,
    unsetTargetFieldValue,
    updateTargetField,
    type TargetEditorField,
    type TargetEditorFieldKind,
    type TargetEditorPrimitive,
} from '@postdot/core'

import { getNativeEditorProfile } from '@/lib/native-presentation'
import * as m from '@/paraglide/messages.js'
import type { Locale } from '@/paraglide/runtime.js'
import { providerForProfile } from '@/providers/registry'

export {
    decodeTargetEnumValue,
    encodeTargetEnumValue,
    readTargetField,
    unsetTargetFieldValue,
    updateTargetField,
    type TargetEditorField,
    type TargetEditorFieldKind,
    type TargetEditorPrimitive,
}

/** Keep generic field controls when the profile does not declare native execution. */
export function getTargetEditorProfile(profile: unknown) {
    const execution = isRecord(profile) && isRecord(profile.execution) ? profile.execution : null
    if (execution?.kind !== 'built_in' || typeof execution.contractId !== 'string') return undefined
    const editorProfile = getNativeEditorProfile({
        kind: 'built_in',
        contractId: execution.contractId,
    })
    return editorProfile === 'plain' ? undefined : editorProfile
}

export function getTargetEditorFields(
    profile: unknown,
    locale?: Locale,
    target?: unknown
): readonly TargetEditorField[] {
    if (!isRecord(profile)) return []
    const provider = providerForProfile(profile)
    const extensions = (provider?.fields ?? [])
        .filter(extension => extension.supports(profile))
        .map(extension => ({
            kind: extension.kind,
            path: extension.path,
            label: extension.label(locale),
        }))

    return collectTargetEditorFields(profile, {
        extensions,
        legacyText: provider?.legacyText,
        textLimit: provider?.textLimit?.(profile, target) ?? null,
        fieldLabel: (path, schemaTitle) => {
            const providerLabel = provider?.fieldLabels?.[path]
            if (
                schemaTitle !== undefined &&
                profile.origin !== 'built_in' &&
                // An untouched copy of the provider's own title is still the provider's.
                schemaTitle !== providerLabel?.('en')
            ) {
                return undefined
            }
            return providerLabel?.(locale)
        },
        optionLabels: path => {
            const options = provider?.optionLabels?.[path]
            return options === undefined
                ? undefined
                : Object.fromEntries(
                      Object.entries(options).map(([value, name]) => [value, name(locale)])
                  )
        },
        builtInLabel: semantic => builtInFieldLabel(semantic, locale),
    })
}

function builtInFieldLabel(semantic: string, locale?: Locale): string | null {
    const options = { locale }
    switch (semantic) {
        case 'primary_text':
            return m.profile_field_body({}, options)
        case 'headline':
            return m.profile_field_headline({}, options)
        case 'language':
            return m.profile_field_language({}, options)
        case 'ordered_media':
            return m.profile_field_media({}, options)
        default:
            return null
    }
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}
