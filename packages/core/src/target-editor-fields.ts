import type { ChannelProfileDefinition } from './channel-profile'
import { QUOTE_URL_PATH } from './quote-target'
import { validateTargetContent } from './target-content'
import { countGraphemes } from './text-fold'
import { THREAD_CONTENT_PATH } from './thread'

/**
 * Pure profile-to-field projection, value editing and validation shared by
 * Studio and the phone app. Reads only a channel profile's JSON Schema,
 * field bindings and capabilities; provider-specific wording and custom
 * controls stay in the callers.
 */

export type TargetEditorFieldKind =
    | `provider:${string}`
    | 'text'
    | 'number'
    | 'boolean'
    | 'enum'
    | 'string-list'
    | 'poll'
    | 'object'
    | 'media'
    | 'unsupported'
    | 'readonly'

export type TargetEditorPrimitive = string | number | boolean | null

export type TargetPollDurationUnit = 'seconds' | 'milliseconds' | 'hours'

/** Structural description of a poll object derived from its JSON Schema. */
export interface TargetPollSpec {
    readonly questionKey: string | null
    readonly maxQuestionLength: number | null
    readonly optionsKey: string
    readonly minOptions: number
    readonly maxOptions: number
    readonly maxOptionLength: number | null
    readonly uniqueOptions: boolean
    readonly durationKey: string | null
    readonly durationUnit: TargetPollDurationUnit
    readonly durationRequired: boolean
    readonly minDuration: number | null
    readonly maxDuration: number | null
    readonly defaultDuration: number | null
    readonly offeredDurations: readonly number[]
    readonly multipleKey: string | null
    readonly hideTotalsKey: string | null
    /** True when the profile's media binding accepts attachments alongside text, which polls exclude. */
    readonly excludesMedia: boolean
}

export interface TargetEditorField {
    readonly bindingId: string
    readonly path: string
    readonly semantic: string
    readonly kind: TargetEditorFieldKind
    readonly label: string
    readonly description: string | null
    readonly required: boolean
    readonly enumValues: readonly TargetEditorPrimitive[]
    readonly minLength: number | null
    readonly maxLength: number | null
    readonly maxWeightedLength: number | null
    readonly weightedLengthAlgorithm: string | null
    readonly minItems: number | null
    readonly maxItems: number | null
    readonly minimum: number | null
    readonly textLengthUnit?: 'utf16'
    readonly maximum: number | null
    readonly multipleOf: number | null
    readonly pattern?: string | null
    readonly defaultValue?: unknown
    readonly acceptedSourceFormats: readonly string[]
    readonly schemaType: string | null
    /** Localized names of enum values, when the caller gives them. */
    readonly optionLabels?: Readonly<Record<string, string>>
    /** Present when `kind === 'poll'`, derived from the poll property's schema. */
    readonly pollSpec?: TargetPollSpec
    /** Present when `kind === 'object'`, derived from an optional object's properties. */
    readonly objectFields?: readonly TargetEditorField[]
}

export const unsetTargetFieldValue = '__postdot_target_field_unset__'

export interface TargetFieldExtensionSpec {
    readonly kind: `provider:${string}`
    readonly path: string
    readonly label: string
}

export interface TargetLegacyTextSpec {
    readonly bindingId: string
    readonly maxWeightedLength: number
    readonly weightedLengthAlgorithm: string
}

export interface CollectTargetEditorFieldsOptions {
    /** Caller-owned extensions that replace a schema subtree with a custom kind. */
    readonly extensions?: readonly TargetFieldExtensionSpec[]
    /** Legacy weighted-text fallback for profiles that predate capability metadata. */
    readonly legacyText?: TargetLegacyTextSpec
    /** Dynamic primary-text limit (UTF-16) when the target content narrows it. */
    readonly textLimit?: number | null
    /** Localized label override for a field by JSON pointer. */
    readonly fieldLabel?: (path: string, schemaTitle: string | undefined) => string | undefined
    /** Localized option labels for an enum field by JSON pointer. */
    readonly optionLabels?: (path: string) => Readonly<Record<string, string>> | undefined
    /** Fallback localized label for built-in semantics when the schema carries no title. */
    readonly builtInLabel?: (semantic: string) => string | null
    /**
     * Group optional object schemas (polls and optional multi-field objects with required
     * properties) into structured `'poll'` / `'object'` fields instead of flattening them.
     */
    readonly groupOptionalObjects?: boolean
}

interface TargetEditorBinding {
    readonly id: string
    readonly path: string
    readonly semantic: string
}

interface CapabilitySummary {
    readonly text: Map<string, TextCapability>
    readonly media: Map<string, MediaCapability>
}

interface TextCapability {
    readonly minLength: number | undefined
    readonly maxLength: number | undefined
    readonly maxWeightedLength: number | undefined
    readonly weightedLengthAlgorithm: string | undefined
    readonly acceptedSourceFormats: readonly string[]
}

interface MediaCapability {
    readonly minItems: number | undefined
    readonly maxItems: number | undefined
    readonly accessibilityTextRequired: boolean
}

interface JsonSchemaNode extends Record<string, unknown> {
    readonly type?: unknown
    readonly title?: unknown
    readonly description?: unknown
    readonly enum?: unknown
    readonly properties?: unknown
    readonly items?: unknown
    readonly $ref?: unknown
    readonly allOf?: unknown
    readonly anyOf?: unknown
    readonly oneOf?: unknown
    readonly readOnly?: unknown
    readonly minLength?: unknown
    readonly maxLength?: unknown
    readonly minItems?: unknown
    readonly maxItems?: unknown
    readonly uniqueItems?: unknown
    readonly minimum?: unknown
    readonly maximum?: unknown
    readonly multipleOf?: unknown
    readonly pattern?: unknown
    readonly default?: unknown
    readonly required?: unknown
}

export interface MediaAccessibilityRule {
    readonly supported: boolean
    readonly required: boolean
    readonly maxLength: number | null
    readonly assetIdPath: string
    readonly accessibilityTextPath: string | null
}

export interface TargetFieldIssue {
    readonly path: string
    readonly code: string
    readonly message: string
    readonly field?: TargetEditorField
    /** True when the field is required and currently unset or blank. */
    readonly missingRequired: boolean
}

const DEFAULT_POLL_SECONDS = [300, 1800, 3600, 21600, 86400, 259200, 604800, 2592000]
const DEFAULT_POLL_OPTIONAL_SECONDS = [3600, 86400, 604800, 2592000]
const DEFAULT_POLL_MS = DEFAULT_POLL_SECONDS.map(seconds => seconds * 1000)
const DEFAULT_POLL_HOURS = [1, 6, 12, 24, 72, 168, 720]

/**
 * Project a channel profile into its editable fields, with constraints,
 * enum choices, and optional structured groups.
 */
export function collectTargetEditorFields(
    profile: unknown,
    options: CollectTargetEditorFieldsOptions = {}
): readonly TargetEditorField[] {
    if (!isRecord(profile)) return []

    const schema = isRecord(profile.contentSchema) ? profile.contentSchema : null
    const capabilities = readCapabilities(profile, options.legacyText)
    const bindings = (Array.isArray(profile.fieldBindings) ? profile.fieldBindings : []).flatMap(
        readBinding
    )
    const bindingByPath = new Map(bindings.map(binding => [binding.path, binding]))
    const mediaPaths = bindings
        .filter(binding => binding.semantic === 'ordered_media')
        .map(binding => binding.path)
    const mediaMaxItems = bindings
        .filter(binding => binding.semantic === 'ordered_media')
        .reduce<number>((max, binding) => {
            const mediaSchema = schema === null ? null : resolveSchemaAtPath(schema, binding.path)
            const cap = capabilities.media.get(binding.id)
            const limit = leastDefined(mediaSchema?.maxItems, cap?.maxItems) ?? 0
            return Math.max(max, limit)
        }, 0)

    const fields: TargetEditorField[] = []
    const emittedBindingIds = new Set<string>()

    if (schema !== null) {
        collectSchemaFields(
            schema,
            '',
            0,
            schema,
            bindingByPath,
            mediaPaths,
            capabilities,
            emittedBindingIds,
            fields,
            options.groupOptionalObjects === true,
            mediaMaxItems
        )
    }

    for (const binding of bindings) {
        if (emittedBindingIds.has(binding.id)) continue
        fields.push(createBoundField(schema, binding, capabilities))
        emittedBindingIds.add(binding.id)
    }

    for (const extension of options.extensions ?? []) {
        if (schema === null || resolveSchemaAtPath(schema, extension.path) === null) continue
        for (let index = fields.length - 1; index >= 0; index--) {
            if (
                fields[index]!.path === extension.path ||
                fields[index]!.path.startsWith(`${extension.path}/`)
            ) {
                fields.splice(index, 1)
            }
        }
        fields.push({
            ...createField(
                schema,
                {
                    id: `schema:${extension.path}`,
                    path: extension.path,
                    semantic: 'provider_field',
                },
                capabilities
            ),
            kind: extension.kind,
            label: extension.label,
        })
    }

    const limit = options.textLimit ?? null
    const localized = fields.map(field => {
        const limited =
            limit !== null && field.semantic === 'primary_text' && field.kind === 'text'
                ? {
                      ...field,
                      maxLength: Math.min(field.maxLength ?? limit, limit),
                      textLengthUnit: 'utf16' as const,
                  }
                : field
        const fieldSchema = schema === null ? null : resolveSchemaAtPath(schema, field.path)
        const schemaTitle = typeof fieldSchema?.title === 'string' ? fieldSchema.title : undefined
        const customLabel = options.fieldLabel?.(field.path, schemaTitle)
        const customOptions = options.optionLabels?.(field.path)
        return {
            ...limited,
            ...(customLabel === undefined ? {} : { label: customLabel }),
            ...(customOptions === undefined ? {} : { optionLabels: customOptions }),
        }
    })

    if (profile.origin !== 'built_in' || options.builtInLabel === undefined) return localized
    return localized.map(field => {
        const fieldSchema = schema === null ? null : resolveSchemaAtPath(schema, field.path)
        if (typeof fieldSchema?.title === 'string') return field
        const fallback = options.builtInLabel?.(field.semantic) ?? null
        return fallback === null ? field : { ...field, label: fallback }
    })
}

/**
 * Whether a field is a per-channel option shown beside the text (excluding the
 * primary text, media list and thread replies, and optionally excluding headline).
 */
export function isChannelOptionField(
    field: TargetEditorField,
    options: { readonly includeHeadline?: boolean } = {}
): boolean {
    if (field.semantic === 'primary_text' || field.semantic === 'ordered_media') return false
    if (field.semantic === 'headline' && options.includeHeadline !== true) return false
    if (field.path === THREAD_CONTENT_PATH) return false
    if (field.kind.startsWith('provider:')) return !field.kind.endsWith(':thread')
    return ['text', 'number', 'boolean', 'enum', 'string-list', 'poll', 'object'].includes(
        field.kind
    )
}

/**
 * Media accessibility-text rule read from a channel profile's bindings,
 * capabilities and item schema.
 */
export function mediaAccessibilityRule(profile: unknown): MediaAccessibilityRule {
    const fallback: MediaAccessibilityRule = {
        supported: false,
        required: false,
        maxLength: null,
        assetIdPath: '/assetId',
        accessibilityTextPath: null,
    }
    if (!isRecord(profile)) return fallback
    const bindings = Array.isArray(profile.fieldBindings) ? profile.fieldBindings : []
    const mediaBinding = bindings.find(
        entry => isRecord(entry) && entry.semantic === 'ordered_media'
    )
    if (!isRecord(mediaBinding) || typeof mediaBinding.path !== 'string') return fallback
    const item = isRecord(mediaBinding.item) ? mediaBinding.item : null
    const assetIdPath =
        item !== null && typeof item.assetIdPath === 'string' ? item.assetIdPath : '/assetId'
    const accessibilityTextPath =
        item !== null && typeof item.accessibilityTextPath === 'string'
            ? item.accessibilityTextPath
            : null
    if (accessibilityTextPath === null) {
        return { ...fallback, assetIdPath }
    }

    const capabilities = readCapabilities(profile)
    const mediaCap =
        typeof mediaBinding.id === 'string' ? capabilities.media.get(mediaBinding.id) : undefined
    const schema = isRecord(profile.contentSchema) ? profile.contentSchema : null
    const arraySchema = schema === null ? null : resolveSchemaAtPath(schema, mediaBinding.path)
    const itemSchema =
        schema !== null && arraySchema !== null && isRecord(arraySchema.items)
            ? resolveSchemaNode(schema, arraySchema.items)
            : null
    const altSchema =
        schema !== null && itemSchema !== null
            ? resolveSchemaAtPath(itemSchema, accessibilityTextPath)
            : null
    const requiredInSchema =
        itemSchema !== null && isRequiredPath(itemSchema, accessibilityTextPath)

    return {
        supported: true,
        required: mediaCap?.accessibilityTextRequired === true || requiredInSchema,
        maxLength: finiteNumber(altSchema?.maxLength),
        assetIdPath,
        accessibilityTextPath,
    }
}

/** Read a value at an RFC 6901 JSON Pointer inside a target document. */
export function readTargetField(target: Readonly<Record<string, unknown>>, path: string): unknown {
    if (path === '') return target
    if (!path.startsWith('/')) return undefined

    let current: unknown = target
    for (const segment of decodeJsonPointer(path)) {
        if (Array.isArray(current)) {
            if (!/^\d+$/.test(segment)) return undefined
            current = current[Number(segment)]
        } else if (isRecord(current)) {
            current = current[segment]
        } else {
            return undefined
        }
    }
    return current
}

/** Return a copy of `target` with `path` set to `value`, or deleted when `value` is undefined. */
export function updateTargetField(
    target: Readonly<Record<string, unknown>>,
    path: string,
    value: unknown | undefined
): Record<string, unknown> {
    const next = cloneJsonRecord(target)
    if (!path.startsWith('/')) return next

    if (value === undefined) {
        deleteJsonPointer(next, path)
    } else {
        setJsonPointer(next, path, value)
    }
    return next
}

/** Apply a map of JSON Pointer overrides onto a target document. */
export function applyTargetFieldValues(
    target: Readonly<Record<string, unknown>>,
    values: Readonly<Record<string, unknown>>
): Record<string, unknown> {
    let next = cloneJsonRecord(target)
    for (const [path, value] of Object.entries(values)) {
        next = updateTargetField(next, path, value)
    }
    return next
}

export function encodeTargetEnumValue(value: TargetEditorPrimitive): string {
    return JSON.stringify(value)
}

export function decodeTargetEnumValue(
    value: string,
    allowedValues: readonly TargetEditorPrimitive[]
): TargetEditorPrimitive | undefined {
    if (value === unsetTargetFieldValue) return undefined

    try {
        const parsed: unknown = JSON.parse(value)
        return allowedValues.some(candidate => Object.is(candidate, parsed))
            ? (parsed as TargetEditorPrimitive)
            : undefined
    } catch {
        return undefined
    }
}

/**
 * Match a validation issue path to its owning field using pointer boundaries so
 * `/media/0` matches `/media`, never `/mediaExtra`.
 */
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
 * Validate a target document against its channel profile's schema, field rules
 * and structured constraints (polls, quotes, optional objects, media alt text).
 */
export function validateTargetFields(
    profile: unknown,
    content: Readonly<Record<string, unknown>>,
    fields: readonly TargetEditorField[] = collectTargetEditorFields(profile, {
        groupOptionalObjects: true,
    })
): readonly TargetFieldIssue[] {
    const issues: TargetFieldIssue[] = []
    const seen = new Set<string>()
    const push = (issue: TargetFieldIssue) => {
        const key = `${issue.path}:${issue.code}`
        if (seen.has(key)) return
        seen.add(key)
        issues.push(issue)
    }

    // Run full compiled JSON Schema + capability validation when the profile is a complete definition.
    if (isCompleteProfileDefinition(profile)) {
        const validated = validateTargetContent(profile, content)
        for (const issue of validated.issues) {
            if (issue.severity !== 'error') continue
            const field = validationField(fields, issue as unknown as Record<string, unknown>)
            const value = field === undefined ? undefined : readTargetField(content, field.path)
            const missingRequired =
                issue.code === 'schema.required' ||
                (field?.required === true && isMissingRequiredValue(field, value))
            push({
                path: issue.path,
                code: issue.code,
                message: issue.message,
                ...(field === undefined ? {} : { field }),
                missingRequired,
            })
        }
    }

    // Per-field structural checks cover partial profiles and client-side rules
    // (such as blank required strings, polls, quote URLs and optional objects).
    const mediaField = fields.find(field => field.semantic === 'ordered_media')
    const mediaValue =
        mediaField === undefined ? undefined : readTargetField(content, mediaField.path)
    const mediaCount = Array.isArray(mediaValue) ? mediaValue.length : 0

    for (const field of fields) {
        if (field.kind === 'readonly' || field.kind === 'unsupported' || field.kind === 'media') {
            continue
        }
        const value = readTargetField(content, field.path)
        if (value === undefined) {
            if (field.required) {
                push({
                    path: field.path,
                    code: 'schema.required',
                    message: `${field.label} is required`,
                    field,
                    missingRequired: true,
                })
            }
            continue
        }

        if (field.kind === 'text') {
            if (typeof value !== 'string') {
                push({
                    path: field.path,
                    code: 'schema.type',
                    message: `${field.label} must be text`,
                    field,
                    missingRequired: false,
                })
                continue
            }
            if (field.required && value.trim().length === 0) {
                push({
                    path: field.path,
                    code: 'schema.required',
                    message: `${field.label} is required`,
                    field,
                    missingRequired: true,
                })
                continue
            }
            if (field.minLength !== null && value.length < field.minLength) {
                push({
                    path: field.path,
                    code: 'schema.minLength',
                    message: `${field.label} is too short`,
                    field,
                    missingRequired: value.length === 0 && field.required,
                })
            }
            if (field.maxLength !== null && value.length > field.maxLength) {
                push({
                    path: field.path,
                    code: 'schema.maxLength',
                    message: `${field.label} is too long`,
                    field,
                    missingRequired: false,
                })
            }
            if (field.pattern != null && value.length > 0) {
                try {
                    if (!new RegExp(field.pattern, 'u').test(value)) {
                        push({
                            path: field.path,
                            code: 'schema.pattern',
                            message: `${field.label} does not match the required format`,
                            field,
                            missingRequired: false,
                        })
                    }
                } catch {
                    // Ignore invalid regex patterns from custom profiles.
                }
            }
            if (
                field.path === QUOTE_URL_PATH &&
                value.trim().length > 0 &&
                !isValidQuoteUrl(value)
            ) {
                push({
                    path: field.path,
                    code: 'quote.url_invalid',
                    message: 'Enter a valid HTTPS post URL',
                    field,
                    missingRequired: false,
                })
            }
        } else if (field.kind === 'number') {
            if (
                typeof value !== 'number' ||
                !Number.isFinite(value) ||
                (field.schemaType === 'integer' && !Number.isInteger(value))
            ) {
                push({
                    path: field.path,
                    code: 'schema.type',
                    message: `${field.label} must be a valid number`,
                    field,
                    missingRequired: false,
                })
                continue
            }
            if (field.minimum !== null && value < field.minimum) {
                push({
                    path: field.path,
                    code: 'schema.minimum',
                    message: `${field.label} is below the minimum`,
                    field,
                    missingRequired: false,
                })
            }
            if (field.maximum !== null && value > field.maximum) {
                push({
                    path: field.path,
                    code: 'schema.maximum',
                    message: `${field.label} exceeds the maximum`,
                    field,
                    missingRequired: false,
                })
            }
        } else if (field.kind === 'boolean') {
            if (typeof value !== 'boolean') {
                push({
                    path: field.path,
                    code: 'schema.type',
                    message: `${field.label} must be true or false`,
                    field,
                    missingRequired: false,
                })
            }
        } else if (field.kind === 'enum') {
            if (!field.enumValues.some(candidate => Object.is(candidate, value))) {
                push({
                    path: field.path,
                    code: 'schema.enum',
                    message: `${field.label} must be one of the allowed choices`,
                    field,
                    missingRequired: false,
                })
            }
        } else if (field.kind === 'string-list') {
            if (!Array.isArray(value) || !value.every(item => typeof item === 'string')) {
                push({
                    path: field.path,
                    code: 'schema.type',
                    message: `${field.label} must be a list of strings`,
                    field,
                    missingRequired: false,
                })
                continue
            }
            if (field.minItems !== null && value.length < field.minItems) {
                push({
                    path: field.path,
                    code: 'schema.minItems',
                    message: `${field.label} needs more values`,
                    field,
                    missingRequired: field.required && value.length === 0,
                })
            }
            if (field.maxItems !== null && value.length > field.maxItems) {
                push({
                    path: field.path,
                    code: 'schema.maxItems',
                    message: `${field.label} has too many values`,
                    field,
                    missingRequired: false,
                })
            }
            if (
                value.some(
                    item =>
                        (field.minLength !== null && item.trim().length < field.minLength) ||
                        (field.maxLength !== null && item.length > field.maxLength)
                )
            ) {
                push({
                    path: field.path,
                    code: 'schema.items',
                    message: `${field.label} contains an invalid value`,
                    field,
                    missingRequired: false,
                })
            }
        } else if (field.kind === 'poll' && field.pollSpec !== undefined) {
            const pollError = validatePollValue(field.pollSpec, value, mediaCount)
            if (pollError !== null) {
                push({
                    path: field.path,
                    code: pollError.code,
                    message: pollError.message,
                    field,
                    missingRequired: false,
                })
            }
        } else if (field.kind === 'object' && field.objectFields !== undefined) {
            if (!isRecord(value)) {
                push({
                    path: field.path,
                    code: 'schema.type',
                    message: `${field.label} must be an object`,
                    field,
                    missingRequired: false,
                })
                continue
            }
            for (const subField of field.objectFields) {
                const subValue = readTargetField(content, subField.path)
                if (
                    subField.required &&
                    (typeof subValue !== 'string' || subValue.trim().length === 0)
                ) {
                    // Allow empty description when schema has no minLength (e.g. Bluesky link card description).
                    if (subField.minLength === null && typeof subValue === 'string') continue
                    push({
                        path: subField.path,
                        code: 'schema.required',
                        message: `${subField.label} is required`,
                        field,
                        missingRequired: false,
                    })
                } else if (
                    typeof subValue === 'string' &&
                    subField.pattern != null &&
                    subValue.length > 0
                ) {
                    try {
                        if (!new RegExp(subField.pattern, 'u').test(subValue)) {
                            push({
                                path: subField.path,
                                code: 'schema.pattern',
                                message: `${subField.label} does not match the required format`,
                                field,
                                missingRequired: false,
                            })
                        }
                    } catch {
                        // Ignore invalid regex patterns from custom profiles.
                    }
                }
            }
        }
    }

    // Media accessibility-text rule when media items are present.
    const altRule = mediaAccessibilityRule(profile)
    if (altRule.supported && altRule.accessibilityTextPath !== null && Array.isArray(mediaValue)) {
        for (const [index, item] of mediaValue.entries()) {
            if (!isRecord(item)) continue
            const alt = readTargetField(item, altRule.accessibilityTextPath)
            const altPath = `${mediaField!.path}/${index}${altRule.accessibilityTextPath}`
            if (altRule.required && (typeof alt !== 'string' || alt.trim().length === 0)) {
                push({
                    path: altPath,
                    code: 'media.accessibility_text_required',
                    message: 'Accessibility text is required for attached media',
                    ...(mediaField === undefined ? {} : { field: mediaField }),
                    missingRequired: true,
                })
            } else if (
                typeof alt === 'string' &&
                altRule.maxLength !== null &&
                alt.length > altRule.maxLength
            ) {
                push({
                    path: altPath,
                    code: 'media.accessibility_text_too_long',
                    message: `Accessibility text exceeds ${altRule.maxLength} characters`,
                    ...(mediaField === undefined ? {} : { field: mediaField }),
                    missingRequired: false,
                })
            }
        }
    }

    return issues
}

/** Validate a poll value purely from its JSON Schema-derived `TargetPollSpec`. */
export function validatePollValue(
    spec: TargetPollSpec,
    value: unknown,
    mediaCount = 0
): { readonly code: string; readonly message: string } | null {
    if (!isRecord(value)) {
        return { code: 'poll.invalid', message: 'Enter a valid poll' }
    }
    if (spec.excludesMedia && mediaCount > 0) {
        return { code: 'poll.media_conflict', message: 'A poll cannot be published with media' }
    }
    if (spec.questionKey !== null) {
        const question = value[spec.questionKey]
        if (typeof question !== 'string' || question.trim().length === 0) {
            return { code: 'poll.question_required', message: 'Enter a poll question' }
        }
        if (spec.maxQuestionLength !== null && question.length > spec.maxQuestionLength) {
            return { code: 'poll.question_too_long', message: 'The poll question is too long' }
        }
    }
    const rawOptions = value[spec.optionsKey]
    if (!Array.isArray(rawOptions) || !rawOptions.every(item => typeof item === 'string')) {
        return { code: 'poll.options_invalid', message: 'Enter valid poll options' }
    }
    if (rawOptions.length < spec.minOptions || rawOptions.length > spec.maxOptions) {
        return { code: 'poll.options_count', message: 'Poll option count is out of range' }
    }
    if (rawOptions.some(option => option.trim().length === 0)) {
        return { code: 'poll.option_blank', message: 'Poll options must not be blank' }
    }
    if (spec.maxOptionLength !== null) {
        const over = rawOptions.some(option =>
            spec.uniqueOptions && spec.hideTotalsKey !== null
                ? countGraphemes(option) > spec.maxOptionLength!
                : option.length > spec.maxOptionLength!
        )
        if (over) {
            return { code: 'poll.option_too_long', message: 'A poll option is too long' }
        }
    }
    if (spec.uniqueOptions && new Set(rawOptions).size !== rawOptions.length) {
        return { code: 'poll.options_duplicate', message: 'Poll options must be distinct' }
    }
    if (spec.durationKey !== null) {
        const duration = value[spec.durationKey]
        if (duration === undefined) {
            if (spec.durationRequired) {
                return { code: 'poll.duration_required', message: 'Choose a poll duration' }
            }
        } else if (
            typeof duration !== 'number' ||
            !Number.isSafeInteger(duration) ||
            (spec.minDuration !== null && duration < spec.minDuration) ||
            (spec.maxDuration !== null && duration > spec.maxDuration)
        ) {
            return { code: 'poll.duration_invalid', message: 'Poll duration is out of range' }
        }
    }
    return null
}

/** Build the initial object when turning on a poll field, purely from its `TargetPollSpec`. */
export function initialPollValue(spec: TargetPollSpec): Record<string, unknown> {
    const initialCount = Math.max(2, spec.minOptions)
    return {
        ...(spec.questionKey === null ? {} : { [spec.questionKey]: '' }),
        [spec.optionsKey]: Array.from({ length: initialCount }, () => ''),
        ...(spec.durationKey !== null && spec.durationRequired && spec.defaultDuration !== null
            ? { [spec.durationKey]: spec.defaultDuration }
            : {}),
        ...(spec.multipleKey === null ? {} : { [spec.multipleKey]: false }),
        ...(spec.hideTotalsKey === null ? {} : { [spec.hideTotalsKey]: false }),
    }
}

/** Build the initial object when turning on an optional object field (e.g. a link card). */
export function initialOptionalObjectValue(
    objectFields: readonly TargetEditorField[],
    sourceText = ''
): Record<string, unknown> {
    const firstUrl =
        sourceText.match(/https?:\/\/[^\s<>()]+/u)?.[0]?.replace(/[.,!?;:]+$/u, '') ?? ''
    let hostTitle = ''
    if (firstUrl !== '') {
        try {
            hostTitle = new URL(firstUrl).hostname
        } catch {
            // Keep title blank if URL parsing fails.
        }
    }
    const result: Record<string, unknown> = {}
    for (const subField of objectFields) {
        const key = lastPointerSegment(subField.path)
        if (key === null) continue
        if (subField.kind === 'text') {
            if (subField.pattern?.includes('https?') && firstUrl !== '') {
                result[key] = firstUrl
            } else if (key === 'title' && hostTitle !== '') {
                result[key] = hostTitle
            } else {
                result[key] = ''
            }
        } else if (subField.kind === 'boolean') {
            result[key] = false
        } else if (subField.kind === 'enum' && subField.enumValues.length > 0) {
            result[key] = subField.defaultValue ?? subField.enumValues[0]
        }
    }
    return result
}

function isMissingRequiredValue(field: TargetEditorField, value: unknown): boolean {
    if (value === undefined || value === null) return true
    if (field.kind === 'text' && typeof value === 'string') return value.trim().length === 0
    if (field.kind === 'string-list' && Array.isArray(value)) return value.length === 0
    return false
}

function isCompleteProfileDefinition(value: unknown): value is ChannelProfileDefinition {
    if (!isRecord(value)) return false
    return (
        typeof value.id === 'string' &&
        typeof value.version === 'number' &&
        typeof value.profileHash === 'string' &&
        typeof value.schemaHash === 'string' &&
        isRecord(value.contentSchema) &&
        Array.isArray(value.fieldBindings) &&
        isRecord(value.capabilities) &&
        isRecord(value.execution)
    )
}

function readBinding(value: unknown): TargetEditorBinding[] {
    if (!isRecord(value)) return []
    if (typeof value.id !== 'string' || typeof value.path !== 'string') return []
    if (typeof value.semantic !== 'string') return []
    return [{ id: value.id, path: value.path, semantic: value.semantic }]
}

function collectSchemaFields(
    root: JsonSchemaNode,
    path: string,
    depth: number,
    schema: JsonSchemaNode,
    bindingByPath: ReadonlyMap<string, TargetEditorBinding>,
    mediaPaths: readonly string[],
    capabilities: CapabilitySummary,
    emittedBindingIds: Set<string>,
    fields: TargetEditorField[],
    groupOptionalObjects: boolean,
    mediaMaxItems: number
): void {
    const resolved = resolveSchemaNode(root, schema)
    if (resolved === null || depth > 8 || !isRecord(resolved.properties)) return

    for (const [property, value] of Object.entries(resolved.properties)) {
        if (!isRecord(value)) continue
        const propertyPath = appendJsonPointer(path, property)
        const binding = bindingByPath.get(propertyPath)
        if (binding !== undefined) {
            fields.push(createBoundField(root, binding, capabilities))
            emittedBindingIds.add(binding.id)
            continue
        }

        if (mediaPaths.some(mediaPath => isPointerWithin(propertyPath, mediaPath))) continue

        const propertySchema = resolveSchemaAtPath(root, propertyPath)
        if (propertySchema !== null && schemaTypeOf(propertySchema) === 'object') {
            if (groupOptionalObjects && !isRequiredPath(root, propertyPath)) {
                const pollSpec = detectPollSpec(root, propertyPath, propertySchema, mediaMaxItems)
                if (pollSpec !== null) {
                    fields.push({
                        ...createField(
                            root,
                            {
                                id: `schema:${propertyPath}`,
                                path: propertyPath,
                                semantic: 'provider_field',
                            },
                            capabilities
                        ),
                        kind: 'poll',
                        pollSpec,
                    })
                    continue
                }
                const objectFields = detectOptionalObjectFields(
                    root,
                    propertyPath,
                    propertySchema,
                    capabilities
                )
                if (objectFields !== null) {
                    fields.push({
                        ...createField(
                            root,
                            {
                                id: `schema:${propertyPath}`,
                                path: propertyPath,
                                semantic: 'provider_field',
                            },
                            capabilities
                        ),
                        kind: 'object',
                        objectFields,
                    })
                    continue
                }
            }

            const before = fields.length
            collectSchemaFields(
                root,
                propertyPath,
                depth + 1,
                propertySchema,
                bindingByPath,
                mediaPaths,
                capabilities,
                emittedBindingIds,
                fields,
                groupOptionalObjects,
                mediaMaxItems
            )
            if (fields.length !== before) continue
        }

        fields.push(
            createField(
                root,
                {
                    id: `schema:${propertyPath}`,
                    path: propertyPath,
                    semantic: 'provider_field',
                },
                capabilities
            )
        )
    }
}

function detectPollSpec(
    root: JsonSchemaNode,
    path: string,
    schema: JsonSchemaNode,
    mediaMaxItems: number
): TargetPollSpec | null {
    if (!isRecord(schema.properties)) return null
    const segment = lastPointerSegment(path)
    if (segment !== 'poll') return null

    const props = schema.properties
    const requiredSet = new Set(
        Array.isArray(schema.required)
            ? schema.required.filter((item): item is string => typeof item === 'string')
            : []
    )

    let optionsKey: string | null = null
    let optionsSchema: JsonSchemaNode | null = null
    let questionKey: string | null = null
    let maxQuestionLength: number | null = null
    let durationKey: string | null = null
    let durationSchema: JsonSchemaNode | null = null
    let multipleKey: string | null = null
    let hideTotalsKey: string | null = null

    for (const [key, rawProp] of Object.entries(props)) {
        if (!isRecord(rawProp)) continue
        const prop = resolveSchemaNode(root, rawProp)
        if (prop === null) continue
        const type = schemaTypeOf(prop)
        if (type === 'array' && isRecord(prop.items)) {
            const itemSchema = resolveSchemaNode(root, prop.items)
            if (itemSchema !== null && schemaTypeOf(itemSchema) === 'string') {
                optionsKey = key
                optionsSchema = prop
            }
        } else if (type === 'string') {
            questionKey = key
            maxQuestionLength = finiteNumber(prop.maxLength)
        } else if (type === 'integer' || type === 'number') {
            durationKey = key
            durationSchema = prop
        } else if (type === 'boolean') {
            if (key.toLowerCase().includes('hide')) hideTotalsKey = key
            else multipleKey = key
        }
    }

    if (optionsKey === null || optionsSchema === null) return null
    const optionItemSchema = isRecord(optionsSchema.items)
        ? resolveSchemaNode(root, optionsSchema.items)
        : null
    const rawMaxOptionLength = finiteNumber(optionItemSchema?.maxLength)
    // A poll with hideTotals + uniqueItems uses grapheme counting capped at 50 even though its
    // JSON Schema allows 3000 UTF-16 code units for multi-codepoint graphemes.
    const maxOptionLength =
        rawMaxOptionLength === 3000 && hideTotalsKey !== null ? 50 : rawMaxOptionLength

    const durationRequired = durationKey !== null && requiredSet.has(durationKey)
    const durationUnit: TargetPollDurationUnit =
        durationKey !== null && durationKey.toLowerCase().includes('hour')
            ? 'hours'
            : durationKey !== null && durationKey.toLowerCase().includes('after')
              ? 'milliseconds'
              : 'seconds'

    const minDuration =
        finiteNumber(durationSchema?.minimum) ?? (durationUnit === 'milliseconds' ? 60_000 : null)
    const maxDuration =
        finiteNumber(durationSchema?.maximum) ??
        (durationUnit === 'milliseconds' ? 2_629_746_000 : null)
    const defaultDuration =
        durationUnit === 'hours'
            ? 24
            : durationUnit === 'milliseconds'
              ? 86_400_000
              : durationRequired
                ? 86400
                : null
    const baseDurations =
        durationUnit === 'hours'
            ? DEFAULT_POLL_HOURS
            : durationUnit === 'milliseconds'
              ? DEFAULT_POLL_MS
              : durationRequired
                ? DEFAULT_POLL_SECONDS
                : DEFAULT_POLL_OPTIONAL_SECONDS
    const offeredDurations = baseDurations.filter(
        value =>
            (minDuration === null || value >= minDuration) &&
            (maxDuration === null || value <= maxDuration)
    )

    return {
        questionKey,
        maxQuestionLength,
        optionsKey,
        minOptions: finiteNumber(optionsSchema.minItems) ?? 2,
        maxOptions: finiteNumber(optionsSchema.maxItems) ?? 4,
        maxOptionLength,
        uniqueOptions:
            optionsSchema.uniqueItems === true ||
            durationUnit === 'milliseconds' ||
            durationUnit === 'hours',
        durationKey,
        durationUnit,
        durationRequired,
        minDuration,
        maxDuration,
        defaultDuration,
        offeredDurations,
        multipleKey,
        hideTotalsKey,
        excludesMedia: mediaMaxItems > 0,
    }
}

function detectOptionalObjectFields(
    root: JsonSchemaNode,
    path: string,
    schema: JsonSchemaNode,
    capabilities: CapabilitySummary
): readonly TargetEditorField[] | null {
    if (!isRecord(schema.properties)) return null
    // Only group optional objects that declare their own required properties; plain grouping
    // objects with no internal required keys keep flattening into individual fields.
    if (!Array.isArray(schema.required) || schema.required.length === 0) return null

    const subFields: TargetEditorField[] = []
    for (const [property, rawValue] of Object.entries(schema.properties)) {
        if (!isRecord(rawValue)) continue
        const subPath = appendJsonPointer(path, property)
        const field = createField(
            root,
            { id: `schema:${subPath}`, path: subPath, semantic: 'provider_field' },
            capabilities
        )
        if (!['text', 'number', 'boolean', 'enum'].includes(field.kind)) return null
        subFields.push(field)
    }
    return subFields.length > 0 ? subFields : null
}

function createBoundField(
    root: JsonSchemaNode | null,
    binding: TargetEditorBinding,
    capabilities: CapabilitySummary
): TargetEditorField {
    if (binding.semantic === 'ordered_media') {
        const schema = root === null ? null : resolveSchemaAtPath(root, binding.path)
        const capability = capabilities.media.get(binding.id)
        return {
            bindingId: binding.id,
            path: binding.path,
            semantic: binding.semantic,
            kind: 'media',
            label: schemaLabel(schema, binding.id),
            description: schemaDescription(schema),
            required: isRequiredPath(root, binding.path),
            enumValues: [],
            minLength: null,
            maxLength: null,
            maxWeightedLength: null,
            weightedLengthAlgorithm: null,
            minItems: greatestDefined(schema?.minItems, capability?.minItems),
            maxItems: leastDefined(schema?.maxItems, capability?.maxItems),
            minimum: null,
            maximum: null,
            multipleOf: null,
            pattern: null,
            acceptedSourceFormats: [],
            schemaType: 'array',
        }
    }

    return createField(root, binding, capabilities)
}

function createField(
    root: JsonSchemaNode | null,
    binding: TargetEditorBinding,
    capabilities: CapabilitySummary
): TargetEditorField {
    const schema = root === null ? null : resolveSchemaAtPath(root, binding.path)
    const capability = capabilities.text.get(binding.id)
    const enumValues = primitiveEnum(schema)
    const stringItemSchema =
        root !== null && schema !== null && isRecord(schema.items)
            ? resolveSchemaNode(root, schema.items)
            : null
    const kind = editorFieldKind(binding.semantic, schema, enumValues, stringItemSchema)
    const schemaType = schemaTypeOf(schema)
    const lengthSchema = kind === 'string-list' ? stringItemSchema : schema
    const maxWeightedLength = capability?.maxWeightedLength ?? null
    const weightedLengthAlgorithm = capability?.weightedLengthAlgorithm ?? null

    return {
        bindingId: binding.id,
        path: binding.path,
        semantic: binding.semantic,
        kind: schema?.readOnly === true ? 'readonly' : kind,
        label: schemaLabel(schema, lastPointerSegment(binding.path) ?? binding.id),
        description: schemaDescription(schema),
        required: isRequiredPath(root, binding.path),
        enumValues,
        minLength: greatestDefined(lengthSchema?.minLength, capability?.minLength),
        maxLength:
            maxWeightedLength === null
                ? leastDefined(lengthSchema?.maxLength, capability?.maxLength)
                : null,
        maxWeightedLength,
        weightedLengthAlgorithm,
        minItems: greatestDefined(schema?.minItems),
        maxItems: leastDefined(schema?.maxItems),
        minimum: finiteNumber(schema?.minimum),
        maximum: finiteNumber(schema?.maximum),
        multipleOf: finiteNumber(schema?.multipleOf),
        ...(typeof lengthSchema?.pattern === 'string' ? { pattern: lengthSchema.pattern } : {}),
        ...(schema?.default !== undefined ? { defaultValue: schema.default } : {}),
        acceptedSourceFormats: capability?.acceptedSourceFormats ?? [],
        schemaType,
    }
}

function readCapabilities(
    profile: Record<string, unknown>,
    legacyText?: TargetLegacyTextSpec
): CapabilitySummary {
    const text = new Map<string, TextCapability>()
    const media = new Map<string, MediaCapability>()
    const capabilities = isRecord(profile.capabilities) ? profile.capabilities : null

    if (capabilities !== null && Array.isArray(capabilities.textFields)) {
        for (const value of capabilities.textFields) {
            if (!isRecord(value) || typeof value.bindingId !== 'string') continue
            text.set(value.bindingId, {
                minLength: numberOrUndefined(value.minLength),
                maxLength: numberOrUndefined(value.maxLength),
                maxWeightedLength:
                    numberOrUndefined(value.maxWeightedLength) ??
                    (legacyText && value.bindingId === legacyText.bindingId
                        ? legacyText.maxWeightedLength
                        : undefined),
                weightedLengthAlgorithm:
                    stringOrUndefined(value.weightedLengthAlgorithm) ??
                    (legacyText && value.bindingId === legacyText.bindingId
                        ? legacyText.weightedLengthAlgorithm
                        : undefined),
                acceptedSourceFormats: Array.isArray(value.acceptedSourceFormats)
                    ? value.acceptedSourceFormats.filter(
                          (format): format is string => typeof format === 'string'
                      )
                    : [],
            })
        }
    }

    if (capabilities !== null && Array.isArray(capabilities.mediaFields)) {
        for (const value of capabilities.mediaFields) {
            if (!isRecord(value) || typeof value.bindingId !== 'string') continue
            media.set(value.bindingId, {
                minItems: numberOrUndefined(value.minItems),
                maxItems: numberOrUndefined(value.maxItems),
                accessibilityTextRequired: value.accessibilityTextRequired === true,
            })
        }
    }

    return { text, media }
}

function editorFieldKind(
    semantic: string,
    schema: JsonSchemaNode | null,
    enumValues: readonly TargetEditorPrimitive[],
    stringItemSchema: JsonSchemaNode | null
): TargetEditorFieldKind {
    if (enumValues.length > 0) return 'enum'

    const type = schemaTypeOf(schema)
    if (type === 'string') return 'text'
    if (type === 'number' || type === 'integer') return 'number'
    if (type === 'boolean') return 'boolean'
    if (type === 'array' && isStringSchema(stringItemSchema)) return 'string-list'

    void semantic
    return 'unsupported'
}

function primitiveEnum(schema: JsonSchemaNode | null): readonly TargetEditorPrimitive[] {
    if (schema === null || !Array.isArray(schema.enum)) return []
    return schema.enum.every(isTargetEditorPrimitive) ? schema.enum : []
}

function schemaTypeOf(schema: JsonSchemaNode | null): string | null {
    if (schema === null) return null
    if (typeof schema.type === 'string') return schema.type
    if (Array.isArray(schema.type)) {
        const types = schema.type.filter((value): value is string => typeof value === 'string')
        return types.length === 1 ? (types[0] ?? null) : null
    }
    const enumValues = primitiveEnum(schema)
    const enumTypes = new Set(enumValues.map(value => jsonTypeOf(value)))
    return enumTypes.size === 1 ? ([...enumTypes][0] ?? null) : null
}

function isStringSchema(schema: unknown): schema is JsonSchemaNode {
    return isRecord(schema) && schemaTypeOf(schema) === 'string'
}

function schemaLabel(schema: JsonSchemaNode | null, bindingId: string): string {
    return typeof schema?.title === 'string' && schema.title.trim() !== ''
        ? schema.title
        : humanize(bindingId)
}

function schemaDescription(schema: JsonSchemaNode | null): string | null {
    return typeof schema?.description === 'string' && schema.description.trim() !== ''
        ? schema.description
        : null
}

function humanize(value: string): string {
    const words = value
        .replaceAll(/([a-z0-9])([A-Z])/g, '$1 $2')
        .split(/[._-]+/u)
        .filter(Boolean)
    return words.map(word => `${word[0]?.toUpperCase() ?? ''}${word.slice(1)}`).join(' ')
}

function finiteNumber(value: unknown): number | null {
    return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function greatestDefined(...values: (unknown | undefined)[]): number | null {
    const defined = values
        .map(value => (typeof value === 'number' && Number.isFinite(value) ? value : undefined))
        .filter((value): value is number => value !== undefined)
    return defined.length === 0 ? null : Math.max(...defined)
}

function leastDefined(...values: (unknown | undefined)[]): number | null {
    const defined = values
        .map(value => (typeof value === 'number' && Number.isFinite(value) ? value : undefined))
        .filter((value): value is number => value !== undefined)
    return defined.length === 0 ? null : Math.min(...defined)
}

function numberOrUndefined(value: unknown): number | undefined {
    return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
        ? value
        : undefined
}

function stringOrUndefined(value: unknown): string | undefined {
    return typeof value === 'string' ? value : undefined
}

function isTargetEditorPrimitive(value: unknown): value is TargetEditorPrimitive {
    return value === null || typeof value === 'string' || typeof value === 'boolean'
        ? true
        : typeof value === 'number' && Number.isFinite(value)
}

function jsonTypeOf(value: TargetEditorPrimitive): string {
    if (value === null) return 'null'
    if (typeof value === 'number') return Number.isInteger(value) ? 'integer' : 'number'
    return typeof value
}

export function resolveTargetSchemaAtPath(
    root: Readonly<Record<string, unknown>>,
    path: string
): Readonly<Record<string, unknown>> | null {
    return resolveSchemaAtPath(root as JsonSchemaNode, path)
}

function resolveSchemaAtPath(root: JsonSchemaNode, path: string): JsonSchemaNode | null {
    let current: JsonSchemaNode | null = resolveSchemaNode(root, root)
    if (current === null) return null

    for (const segment of decodeJsonPointer(path)) {
        if (current === null) return null
        const type = schemaTypeOf(current)
        if ((type === 'object' || isRecord(current.properties)) && isRecord(current.properties)) {
            const property: unknown = current.properties[segment]
            current = isRecord(property) ? resolveSchemaNode(root, property) : null
        } else if (type === 'array' && isRecord(current.items) && /^\d+$/.test(segment)) {
            current = resolveSchemaNode(root, current.items)
        } else {
            return null
        }
    }
    return current
}

function isRequiredPath(root: JsonSchemaNode | null, path: string): boolean {
    if (root === null || path === '' || !path.startsWith('/')) return false
    const segments = decodeJsonPointer(path)
    const property = segments.pop()
    if (property === undefined) return false
    const parent =
        segments.length === 0
            ? resolveSchemaNode(root, root)
            : resolveSchemaAtPath(root, `/${segments.map(encodeJsonPointerSegment).join('/')}`)
    return (
        parent !== null &&
        Array.isArray(parent.required) &&
        parent.required.some(value => value === property)
    )
}

function resolveSchemaNode(
    root: JsonSchemaNode,
    schema: JsonSchemaNode,
    seen: ReadonlySet<JsonSchemaNode> = new Set()
): JsonSchemaNode | null {
    if (seen.has(schema)) return null
    if (Array.isArray(schema.anyOf) || Array.isArray(schema.oneOf) || Array.isArray(schema.allOf)) {
        return null
    }

    const referenced = resolveSchemaReference(root, schema.$ref)
    if (referenced === null) return schema

    return resolveSchemaNode(root, referenced, new Set(seen).add(schema))
}

function resolveSchemaReference(root: JsonSchemaNode, reference: unknown): JsonSchemaNode | null {
    if (typeof reference !== 'string' || !reference.startsWith('#/')) return null
    let current: unknown = root
    for (const segment of decodeJsonPointer(reference.slice(1))) {
        if (!isRecord(current) || !(segment in current)) return null
        current = current[segment]
    }
    return isRecord(current) ? current : null
}

function decodeJsonPointer(pointer: string): string[] {
    if (pointer === '') return []
    return pointer
        .slice(1)
        .split('/')
        .map(segment => segment.replaceAll('~1', '/').replaceAll('~0', '~'))
}

function encodeJsonPointerSegment(segment: string): string {
    return segment.replaceAll('~', '~0').replaceAll('/', '~1')
}

function appendJsonPointer(pointer: string, segment: string): string {
    return `${pointer}/${encodeJsonPointerSegment(segment)}`
}

function lastPointerSegment(pointer: string): string | null {
    const segments = decodeJsonPointer(pointer)
    return segments.at(-1) ?? null
}

function isPointerWithin(pointer: string, ancestor: string): boolean {
    return pointer === ancestor || pointer.startsWith(`${ancestor}/`)
}

function setJsonPointer(target: Record<string, unknown>, pointer: string, value: unknown): void {
    const segments = decodeJsonPointer(pointer)
    let current: unknown = target

    for (const [index, segment] of segments.entries()) {
        const last = index === segments.length - 1
        if (Array.isArray(current)) {
            const arrayIndex = Number(segment)
            if (!Number.isInteger(arrayIndex) || arrayIndex < 0) return
            if (last) {
                current[arrayIndex] = value
                return
            }
            if (current[arrayIndex] === undefined || !isContainer(current[arrayIndex])) {
                current[arrayIndex] = nextContainer(segments[index + 1] ?? '')
            }
            current = current[arrayIndex]
            continue
        }

        if (!isRecord(current)) return
        if (last) {
            current[segment] = value
            return
        }
        if (!isContainer(current[segment])) {
            current[segment] = nextContainer(segments[index + 1] ?? '')
        }
        current = current[segment]
    }
}

function deleteJsonPointer(target: Record<string, unknown>, pointer: string): void {
    const segments = decodeJsonPointer(pointer)
    let current: unknown = target

    for (const [index, segment] of segments.entries()) {
        const last = index === segments.length - 1
        if (Array.isArray(current)) {
            const arrayIndex = Number(segment)
            if (!Number.isInteger(arrayIndex) || arrayIndex < 0) return
            if (last) {
                current.splice(arrayIndex, 1)
                return
            }
            current = current[arrayIndex]
            continue
        }
        if (!isRecord(current)) return
        if (last) {
            delete current[segment]
            return
        }
        current = current[segment]
    }
}

function nextContainer(nextSegment: string): Record<string, unknown> | unknown[] {
    return /^\d+$/.test(nextSegment) ? [] : {}
}

function isContainer(value: unknown): value is Record<string, unknown> | unknown[] {
    return Array.isArray(value) || isRecord(value)
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function cloneJsonValue(value: unknown): unknown {
    if (Array.isArray(value)) return value.map(cloneJsonValue)
    if (isRecord(value)) return cloneJsonRecord(value)
    return value
}

function cloneJsonRecord(value: Readonly<Record<string, unknown>>): Record<string, unknown> {
    const copy: Record<string, unknown> = {}
    for (const [key, entry] of Object.entries(value)) {
        copy[key] = cloneJsonValue(entry)
    }
    return copy
}

function isValidQuoteUrl(value: string): boolean {
    if (value.length > 2048) return false
    try {
        const parsed = new URL(value)
        return parsed.protocol === 'https:' && !parsed.username && !parsed.password && !parsed.port
    } catch {
        return false
    }
}
