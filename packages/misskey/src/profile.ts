import type {
    ChannelProfileDefinition,
    ChannelProfileValidationAdapter,
    ValidationIssue,
} from '@postdot/core'

import {
    MISSKEY_EXECUTION_CONTRACT_REVISION,
    MISSKEY_MAX_CW_LENGTH,
    MISSKEY_MAX_TEXT_LENGTH,
    MISSKEY_PROVIDER,
    misskeyVisibilities,
    type MisskeyVisibility,
} from './contract'

export const misskeyChannelProfile: ChannelProfileDefinition = {
    id: MISSKEY_PROVIDER,
    version: 1,
    profileHash: 'sha256:postdot-misskey-note-v1',
    schemaHash: 'sha256:postdot-misskey-note-schema-v1',
    origin: 'built_in',
    contentSchema: {
        type: 'object',
        properties: {
            text: {
                type: 'string',
                minLength: 1,
                maxLength: MISSKEY_MAX_TEXT_LENGTH,
            },
            media: {
                type: 'array',
                maxItems: 0,
                items: {
                    type: 'object',
                    properties: {
                        assetId: { type: 'string', minLength: 1 },
                        accessibilityText: { type: 'string', minLength: 1 },
                    },
                    required: ['assetId'],
                    additionalProperties: false,
                },
            },
            visibility: {
                title: 'Visibility',
                description: 'Who can see this note on the Misskey server.',
                enum: [...misskeyVisibilities],
            },
            cw: {
                type: 'string',
                title: 'Content warning',
                description: 'Short warning shown instead of the note text until expanded.',
                minLength: 1,
                maxLength: MISSKEY_MAX_CW_LENGTH,
            },
            localOnly: {
                type: 'boolean',
                title: 'Local only',
                description: 'Keep this note on this server only, without federation.',
            },
        },
        required: ['text', 'media'],
        additionalProperties: false,
    },
    fieldBindings: [
        { id: 'text', semantic: 'primary_text', path: '/text' },
        {
            id: 'media',
            semantic: 'ordered_media',
            path: '/media',
            item: { assetIdPath: '/assetId', accessibilityTextPath: '/accessibilityText' },
        },
    ],
    capabilities: {
        revision: 'note-v1',
        textFields: [
            {
                bindingId: 'text',
                acceptedSourceFormats: ['plain_text'],
                maxLength: MISSKEY_MAX_TEXT_LENGTH,
            },
        ],
        mediaFields: [],
        relations: [],
    },
    execution: {
        kind: 'built_in',
        contractId: MISSKEY_PROVIDER,
        revision: MISSKEY_EXECUTION_CONTRACT_REVISION,
    },
}

export function isMisskeyVisibility(value: unknown): value is MisskeyVisibility {
    return typeof value === 'string' && (misskeyVisibilities as readonly string[]).includes(value)
}

function capabilityIssue(path: string, code: string, message: string): ValidationIssue {
    return {
        path,
        severity: 'error',
        source: 'capability',
        code,
        message,
    }
}

export const misskeyChannelProfileValidationAdapter: ChannelProfileValidationAdapter = {
    contractId: MISSKEY_PROVIDER,
    validate(profile, content) {
        if (
            profile.execution.kind !== 'built_in' ||
            profile.execution.contractId !== MISSKEY_PROVIDER ||
            profile.execution.revision !== MISSKEY_EXECUTION_CONTRACT_REVISION
        ) {
            return []
        }

        const issues: ValidationIssue[] = []

        if (typeof content.text === 'string' && content.text.trim().length === 0) {
            issues.push(
                capabilityIssue('/text', 'misskey.text_blank', 'Enter non-blank Misskey note text')
            )
        }
        if (content.visibility !== undefined && !isMisskeyVisibility(content.visibility)) {
            issues.push(
                capabilityIssue(
                    '/visibility',
                    'misskey.visibility_invalid',
                    'Choose public, home or followers for the Misskey note visibility'
                )
            )
        }
        if (typeof content.cw === 'string' && content.cw.trim().length === 0) {
            issues.push(
                capabilityIssue(
                    '/cw',
                    'misskey.cw_invalid',
                    'Enter a non-blank content warning or leave it unset'
                )
            )
        }
        if (typeof content.cw === 'string' && content.cw.trim().length > MISSKEY_MAX_CW_LENGTH) {
            issues.push(
                capabilityIssue(
                    '/cw',
                    'misskey.cw_invalid',
                    'The Misskey content warning is too long'
                )
            )
        }
        if (content.localOnly !== undefined && typeof content.localOnly !== 'boolean') {
            issues.push(
                capabilityIssue(
                    '/localOnly',
                    'misskey.local_only_invalid',
                    'The Misskey local only option must be true or false'
                )
            )
        }

        return issues
    },
}

export function readMisskeyTextContent(content: Readonly<Record<string, unknown>>): string | null {
    const text = content.text
    return typeof text === 'string' && text.trim().length > 0 ? text : null
}

export type MisskeyNoteOptionalContentResult =
    | {
          readonly ok: true
          readonly options: {
              readonly visibility?: MisskeyVisibility
              readonly cw?: string
              readonly localOnly?: boolean
          }
      }
    | { readonly ok: false; readonly message: string }

export function readMisskeyNoteOptionalContent(
    content: Readonly<Record<string, unknown>>
): MisskeyNoteOptionalContentResult {
    let visibility: MisskeyVisibility | undefined
    if (content.visibility !== undefined) {
        if (!isMisskeyVisibility(content.visibility)) {
            return { ok: false, message: 'The Misskey note visibility is invalid' }
        }
        visibility = content.visibility
    }

    let cw: string | undefined
    if (content.cw !== undefined) {
        if (typeof content.cw !== 'string') {
            return { ok: false, message: 'The Misskey content warning must be a string' }
        }
        const trimmed = content.cw.trim()
        if (trimmed.length === 0 || trimmed.length > MISSKEY_MAX_CW_LENGTH) {
            return { ok: false, message: 'The Misskey content warning is invalid' }
        }
        cw = trimmed
    }

    let localOnly: boolean | undefined
    if (content.localOnly !== undefined) {
        if (typeof content.localOnly !== 'boolean') {
            return { ok: false, message: 'The Misskey local only option must be a boolean' }
        }
        localOnly = content.localOnly
    }

    return {
        ok: true,
        options: {
            ...(visibility === undefined ? {} : { visibility }),
            ...(cw === undefined ? {} : { cw }),
            ...(localOnly === undefined ? {} : { localOnly }),
        },
    }
}
