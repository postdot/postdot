import {
    initialOptionalObjectValue,
    isAiLabelPath,
    QUOTE_URL_PATH,
    readTargetField,
    remindsOfAiLabel,
    type TargetEditorField,
    type TargetEditorPrimitive,
    type TargetFieldIssue,
} from '@postdot/core'
import * as Linking from 'expo-linking'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Pressable, Text, View } from 'react-native'

import { getMedia, listPublicationsPage } from '../../lib/api'
import { formatLocaleNumber } from '../../lib/dates'
import { queryKeys } from '../../lib/query-cache'
import { useApp } from '../../lib/state'
import { contentTextStyle } from '../../lib/text-direction'
import { fontFor } from '../../lib/theme'
import { useCachedQuery } from '../../lib/use-query'
import { SolarIcon } from '../Icon'
import { GroupedSection } from '../primitives/GroupedSection'
import type { MenuItem } from '../primitives/menu-types'
import { MenuRow } from '../primitives/MenuRow'
import { SwitchRow } from '../primitives/SwitchRow'
import { TextField } from '../primitives/TextField'
import {
    contentLanguageChoices,
    contentLanguageLabel,
    enumOptionLabelFor,
    fieldConstraintHint,
    fieldErrorText,
    fieldLabelFor,
} from './field-labels'
import { PollField } from './PollField'
import { TextAction } from './TextAction'

export const UPLOAD_CONSENT_PATH = '/agreeToYouTubeUploadTerms'

/**
 * Snapshot token matching YouTube's upload consent contract. Changing the video
 * or any covered field produces a different token, so consent must be re-confirmed.
 */
export function uploadConsentToken(
    target: Readonly<Record<string, unknown>>,
    mediaId: string | null
): string | null {
    if (typeof target.title !== 'string' || target.title.trim().length === 0) return null
    if (mediaId === null || mediaId.trim().length === 0) return null
    return JSON.stringify([
        1,
        mediaId,
        target.title,
        target.description ?? '',
        target.categoryId ?? '22',
        target.privacy ?? 'private',
        target.madeForKids,
        target.containsSyntheticMedia,
        target.notifySubscribers ?? false,
    ])
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isUrlField(field: TargetEditorField): boolean {
    if (field.path === QUOTE_URL_PATH) return true
    if (field.pattern?.includes('https?')) return true
    const lower = field.path.toLowerCase()
    return (
        lower.endsWith('url') ||
        lower.endsWith('uri') ||
        lower.endsWith('link') ||
        lower.endsWith('slug')
    )
}

function isLanguageField(field: TargetEditorField): boolean {
    return field.semantic === 'language' || field.path.endsWith('/language')
}

/** True for controls that sit cleanly inside a single grouped section of rows. */
function isRowControl(field: TargetEditorField): boolean {
    if (field.path === UPLOAD_CONSENT_PATH) return false
    if (field.kind === 'enum' || field.kind === 'boolean') return true
    if (field.kind === 'text' && isLanguageField(field)) return true
    return false
}

/**
 * Schema-driven platform fields for the channel currently being edited.
 * Quiet, single column, using only the app's native row and field primitives.
 */
export function ChannelFields({
    builtIn,
    channelId,
    fields,
    target,
    issues,
    sourceText,
    mediaCount,
    libraryAssetIds,
    consentMediaId,
    disabled,
    onChangeField,
    onFieldLayout,
}: {
    readonly builtIn: boolean
    readonly channelId: string
    readonly fields: readonly TargetEditorField[]
    readonly target: Readonly<Record<string, unknown>>
    readonly issues: readonly TargetFieldIssue[]
    readonly sourceText: string
    readonly mediaCount: number
    /** The attached files that come from the media library, which knows what was generated. */
    readonly libraryAssetIds: readonly string[]
    /** Identifier of the single attached media item when present, for upload consent. */
    readonly consentMediaId: string | null
    readonly disabled: boolean
    readonly onChangeField: (path: string, value: unknown | undefined) => void
    /** Reports each field's Y offset inside this section so one tap can scroll to it. */
    readonly onFieldLayout?: (path: string, y: number) => void
}) {
    const { say, theme, locale } = useApp()

    const issueByPath = useMemo(() => {
        const map = new Map<string, TargetFieldIssue>()
        for (const issue of issues) {
            const path = issue.field?.path ?? issue.path
            if (!map.has(path)) map.set(path, issue)
        }
        return map
    }, [issues])

    // The words come first: what a platform adds waits behind one line, unless it is asked for.
    const [open, setOpen] = useState(false)
    const asked = issues.length > 0
    // Open for what is missing, it stays open once that is given.
    useEffect(() => {
        if (asked) setOpen(true)
    }, [asked])
    const given = fields.filter(({ path }) => {
        const value = readTargetField(target, path)
        return value !== undefined && value !== null && value !== '' && value !== false
    }).length

    if (fields.length === 0) return null

    // Group consecutive row-like controls (MenuRow / SwitchRow) into one GroupedSection.
    const blocks: (
        | { readonly kind: 'rows'; readonly fields: readonly TargetEditorField[] }
        | { readonly kind: 'single'; readonly field: TargetEditorField }
    )[] = []

    for (const field of fields) {
        if (isRowControl(field)) {
            const previous = blocks.at(-1)
            if (previous?.kind === 'rows') {
                blocks[blocks.length - 1] = { kind: 'rows', fields: [...previous.fields, field] }
            } else {
                blocks.push({ kind: 'rows', fields: [field] })
            }
        } else {
            blocks.push({ kind: 'single', field })
        }
    }

    return (
        <View style={{ gap: 14 }}>
            <Pressable
                accessibilityRole="button"
                accessibilityState={{ expanded: open || asked }}
                onPress={() => setOpen(now => !now)}
                style={({ pressed }) => ({
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 8,
                    minHeight: 44,
                    paddingHorizontal: 4,
                    opacity: pressed ? 0.6 : 1,
                })}>
                <Text
                    style={{
                        flex: 1,
                        color: theme.ink,
                        fontFamily: fontFor(500, locale),
                        fontSize: 15,
                    }}>
                    {say('channel_options')}
                </Text>
                {given === 0 ? null : (
                    <Text
                        style={{
                            color: theme.muted,
                            fontFamily: fontFor(500, locale),
                            fontSize: 14,
                            fontVariant: ['tabular-nums'],
                        }}>
                        {formatLocaleNumber(locale, given)}
                    </Text>
                )}
                <View style={open || asked ? { transform: [{ rotate: '180deg' }] } : undefined}>
                    <SolarIcon name="chevronDown" color={theme.muted} size={16} />
                </View>
            </Pressable>
            <AiLabelReminder
                builtIn={builtIn}
                field={fields.find(field => isAiLabelPath(field.path))}
                target={target}
                assetIds={libraryAssetIds}
            />
            {(open || asked ? blocks : []).map((block, blockIndex) => {
                if (block.kind === 'rows') {
                    const rowErrors = block.fields.flatMap(field => {
                        const error = fieldErrorText(
                            field,
                            issueByPath.get(field.path),
                            builtIn,
                            locale,
                            say
                        )
                        return error === undefined ? [] : [{ path: field.path, error }]
                    })
                    return (
                        <View
                            key={`rows-${blockIndex}`}
                            onLayout={event => {
                                const y = event.nativeEvent.layout.y
                                for (const field of block.fields) onFieldLayout?.(field.path, y)
                            }}
                            style={{ gap: 6 }}>
                            <GroupedSection>
                                {block.fields.map(field => (
                                    <RowControlField
                                        key={field.path}
                                        field={field}
                                        builtIn={builtIn}
                                        value={readTargetField(target, field.path)}
                                        disabled={disabled}
                                        onChange={next => onChangeField(field.path, next)}
                                    />
                                ))}
                            </GroupedSection>
                            {rowErrors.map(({ path, error }) => (
                                <Text
                                    key={path}
                                    accessibilityLiveRegion="polite"
                                    style={{
                                        color: theme.danger,
                                        fontFamily: fontFor(400, locale),
                                        fontSize: 13,
                                    }}>
                                    {error}
                                </Text>
                            ))}
                        </View>
                    )
                }

                const field = block.field
                const value = readTargetField(target, field.path)
                const error = fieldErrorText(
                    field,
                    issueByPath.get(field.path),
                    builtIn,
                    locale,
                    say
                )

                return (
                    <View
                        key={field.path}
                        onLayout={event => onFieldLayout?.(field.path, event.nativeEvent.layout.y)}>
                        {field.path === UPLOAD_CONSENT_PATH ? (
                            <UploadConsentField
                                target={target}
                                consentMediaId={consentMediaId}
                                value={value}
                                disabled={disabled}
                                error={error}
                                onChange={next => onChangeField(field.path, next)}
                            />
                        ) : field.path === QUOTE_URL_PATH ? (
                            <QuoteUrlField
                                channelId={channelId}
                                field={field}
                                builtIn={builtIn}
                                value={value}
                                disabled={disabled}
                                error={error}
                                onChange={next => onChangeField(field.path, next)}
                            />
                        ) : field.kind === 'poll' && field.pollSpec !== undefined ? (
                            <PollField
                                field={field}
                                spec={field.pollSpec}
                                value={value}
                                mediaCount={mediaCount}
                                disabled={disabled}
                                error={error}
                                onChange={next => onChangeField(field.path, next)}
                            />
                        ) : field.kind === 'object' && field.objectFields !== undefined ? (
                            <OptionalObjectField
                                field={field}
                                builtIn={builtIn}
                                value={value}
                                sourceText={sourceText}
                                disabled={disabled}
                                error={error}
                                onChange={next => onChangeField(field.path, next)}
                            />
                        ) : field.kind === 'string-list' ? (
                            <StringListField
                                field={field}
                                builtIn={builtIn}
                                value={value}
                                disabled={disabled}
                                error={error}
                                onChange={next => onChangeField(field.path, next)}
                            />
                        ) : field.kind === 'number' ? (
                            <NumberInputField
                                field={field}
                                builtIn={builtIn}
                                value={value}
                                disabled={disabled}
                                error={error}
                                onChange={next => onChangeField(field.path, next)}
                            />
                        ) : field.kind === 'text' ? (
                            <TextField
                                label={fieldLabelFor(field, builtIn, say)}
                                value={typeof value === 'string' ? value : ''}
                                onChangeText={next =>
                                    onChangeField(
                                        field.path,
                                        next === '' && !field.required ? undefined : next
                                    )
                                }
                                hint={fieldConstraintHint(field, locale, say)}
                                error={error}
                                editable={!disabled}
                                keyboardType={isUrlField(field) ? 'url' : 'default'}
                                autoCapitalize={isUrlField(field) ? 'none' : 'sentences'}
                                ltr={isUrlField(field)}
                            />
                        ) : field.kind === 'readonly' || field.kind === 'unsupported' ? (
                            <View style={{ gap: 2 }}>
                                <Text
                                    style={{
                                        color: theme.muted,
                                        fontFamily: fontFor(500, locale),
                                        fontSize: 13,
                                    }}>
                                    {fieldLabelFor(field, builtIn, say)}
                                </Text>
                                <Text
                                    style={{
                                        color: theme.muted,
                                        fontFamily: fontFor(400, locale),
                                        fontSize: 13,
                                        lineHeight: 18,
                                    }}>
                                    {field.kind === 'readonly'
                                        ? say('editor_target_read_only_description')
                                        : say('editor_target_unsupported_description')}
                                </Text>
                            </View>
                        ) : null}
                    </View>
                )
            })}
        </View>
    )
}

function RowControlField({
    field,
    builtIn,
    value,
    disabled,
    onChange,
}: {
    readonly field: TargetEditorField
    readonly builtIn: boolean
    readonly value: unknown
    readonly disabled: boolean
    readonly onChange: (value: unknown | undefined) => void
}) {
    const { say, locale } = useApp()
    const label = fieldLabelFor(field, builtIn, say)

    if (field.kind === 'boolean') {
        // A required boolean without a default must be explicitly answered.
        if (field.required && field.defaultValue === undefined) {
            const display =
                value === true
                    ? say('editor_target_yes')
                    : value === false
                      ? say('editor_target_no')
                      : say('editor_target_not_set')
            const items: MenuItem[] = [
                {
                    id: 'true',
                    label: say('editor_target_yes'),
                    selected: value === true,
                    onPress: () => onChange(true),
                },
                {
                    id: 'false',
                    label: say('editor_target_no'),
                    selected: value === false,
                    onPress: () => onChange(false),
                },
            ]
            return <MenuRow label={label} value={display} groups={[items]} />
        }

        const checked =
            typeof value === 'boolean'
                ? value
                : typeof field.defaultValue === 'boolean'
                  ? field.defaultValue
                  : false
        return (
            <SwitchRow
                label={label}
                hint={field.description ?? undefined}
                value={checked}
                disabled={disabled}
                onChange={next => onChange(next)}
            />
        )
    }

    if (field.kind === 'enum') {
        const hasValue = field.enumValues.some(candidate => Object.is(candidate, value))
        const effective = hasValue ? (value as TargetEditorPrimitive) : undefined
        const defaultPrimitive =
            field.defaultValue !== undefined &&
            field.enumValues.some(candidate => Object.is(candidate, field.defaultValue))
                ? (field.defaultValue as TargetEditorPrimitive)
                : undefined
        const display =
            effective !== undefined
                ? enumOptionLabelFor(field, effective, say)
                : defaultPrimitive !== undefined
                  ? enumOptionLabelFor(field, defaultPrimitive, say)
                  : say('editor_target_not_set')

        const items: MenuItem[] = [
            ...(!field.required
                ? [
                      {
                          id: '__unset__',
                          label: say('editor_target_not_set'),
                          selected: !hasValue,
                          onPress: () => onChange(undefined),
                      },
                  ]
                : []),
            ...field.enumValues.map(option => ({
                id: JSON.stringify(option),
                label: enumOptionLabelFor(field, option, say),
                selected: hasValue && Object.is(option, value),
                onPress: () => onChange(option),
            })),
        ]
        return <MenuRow label={label} value={display} groups={[items]} />
    }

    // Content language field (`semantic === 'language'` or `/language`).
    const current = typeof value === 'string' && value.trim() !== '' ? value.trim() : ''
    const choices = contentLanguageChoices(locale, current)
    const display =
        current === '' ? say('language_picker_placeholder') : contentLanguageLabel(current, locale)
    const items: MenuItem[] = [
        ...(!field.required
            ? [
                  {
                      id: '__unset__',
                      label: say('language_picker_placeholder'),
                      selected: current === '',
                      onPress: () => onChange(undefined),
                  },
              ]
            : []),
        ...choices.map(choice => ({
            id: choice.tag,
            label: choice.label,
            selected: choice.tag === current,
            onPress: () => onChange(choice.tag),
        })),
    ]
    return <MenuRow label={label} value={display} groups={[items]} />
}

function NumberInputField({
    field,
    builtIn,
    value,
    disabled,
    error,
    onChange,
}: {
    readonly field: TargetEditorField
    readonly builtIn: boolean
    readonly value: unknown
    readonly disabled: boolean
    readonly error?: string
    readonly onChange: (value: unknown | undefined) => void
}) {
    const { say, locale } = useApp()
    const [draft, setDraft] = useState(
        typeof value === 'number' && Number.isFinite(value) ? String(value) : ''
    )

    useEffect(() => {
        const formatted = typeof value === 'number' && Number.isFinite(value) ? String(value) : ''
        setDraft(current => {
            if (current.trim() === '' && formatted === '') return current
            return Number(current) === value ? current : formatted
        })
    }, [value])

    return (
        <TextField
            label={fieldLabelFor(field, builtIn, say)}
            value={draft}
            onChangeText={next => {
                setDraft(next)
                const trimmed = next.trim()
                if (trimmed === '') {
                    onChange(undefined)
                    return
                }
                if (!/^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/u.test(trimmed)) return
                const parsed = Number(trimmed)
                if (Number.isFinite(parsed)) onChange(parsed)
            }}
            hint={fieldConstraintHint(field, locale, say)}
            error={error}
            editable={!disabled}
            keyboardType="number-pad"
            ltr
        />
    )
}

function StringListField({
    field,
    builtIn,
    value,
    disabled,
    error,
    onChange,
}: {
    readonly field: TargetEditorField
    readonly builtIn: boolean
    readonly value: unknown
    readonly disabled: boolean
    readonly error?: string
    readonly onChange: (value: unknown | undefined) => void
}) {
    const { say, theme, locale } = useApp()
    const label = fieldLabelFor(field, builtIn, say)
    const items =
        Array.isArray(value) && value.every(entry => typeof entry === 'string') ? value : []
    const hint = fieldConstraintHint(field, locale, say)

    const update = (next: readonly string[]) => {
        onChange(next.length === 0 && !field.required ? undefined : [...next])
    }

    return (
        <View style={{ gap: 8 }}>
            <Text
                style={{
                    color: theme.muted,
                    fontFamily: fontFor(500, locale),
                    fontSize: 13,
                }}>
                {label}
            </Text>
            {items.map((entry, index) => {
                const number = formatLocaleNumber(locale, index + 1)
                return (
                    <View
                        key={`${field.path}-${index}`}
                        style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 6 }}>
                        <View style={{ flex: 1 }}>
                            <TextField
                                label={say('editor_target_item', { label, index: number })}
                                value={entry}
                                onChangeText={next =>
                                    update(items.map((item, at) => (at === index ? next : item)))
                                }
                                editable={!disabled}
                                autoCapitalize="none"
                            />
                        </View>
                        <Pressable
                            accessibilityRole="button"
                            accessibilityLabel={say('editor_target_remove_item', {
                                label,
                                index: number,
                            })}
                            disabled={
                                disabled ||
                                (field.minItems !== null && items.length <= field.minItems)
                            }
                            onPress={() => update(items.filter((_, at) => at !== index))}
                            style={({ pressed }) => ({
                                width: 44,
                                height: 52,
                                alignItems: 'center',
                                justifyContent: 'center',
                                opacity:
                                    disabled ||
                                    (field.minItems !== null && items.length <= field.minItems)
                                        ? 0.35
                                        : pressed
                                          ? 0.6
                                          : 1,
                            })}>
                            <SolarIcon name="close" color={theme.muted} size={18} />
                        </Pressable>
                    </View>
                )
            })}
            {field.maxItems === null || items.length < field.maxItems ? (
                <TextAction
                    icon="plus"
                    label={say('editor_target_add_value')}
                    disabled={disabled}
                    onPress={() => update([...items, ''])}
                />
            ) : null}
            {error !== undefined ? (
                <Text
                    accessibilityLiveRegion="polite"
                    style={{ color: theme.danger, fontFamily: fontFor(400, locale), fontSize: 13 }}>
                    {error}
                </Text>
            ) : hint !== undefined ? (
                <Text
                    style={{ color: theme.muted, fontFamily: fontFor(400, locale), fontSize: 13 }}>
                    {hint}
                </Text>
            ) : null}
        </View>
    )
}

function OptionalObjectField({
    field,
    builtIn,
    value,
    sourceText,
    disabled,
    error,
    onChange,
}: {
    readonly field: TargetEditorField
    readonly builtIn: boolean
    readonly value: unknown
    readonly sourceText: string
    readonly disabled: boolean
    readonly error?: string
    readonly onChange: (value: unknown | undefined) => void
}) {
    const { say, theme, locale } = useApp()
    const subFields = field.objectFields ?? []
    const enabled = value !== undefined
    const record = isRecord(value) ? value : {}
    const label = fieldLabelFor(field, builtIn, say)

    const updateKey = (subField: TargetEditorField, nextValue: unknown) => {
        const key = subField.path.split('/').at(-1)
        if (!key) return
        const next: Record<string, unknown> = { ...record }
        if (nextValue === undefined) delete next[key]
        else next[key] = nextValue
        onChange(next)
    }

    return (
        <View style={{ gap: 12 }}>
            <GroupedSection>
                <SwitchRow
                    label={label}
                    value={enabled}
                    disabled={disabled}
                    onChange={checked =>
                        onChange(
                            checked ? initialOptionalObjectValue(subFields, sourceText) : undefined
                        )
                    }
                />
            </GroupedSection>
            {enabled ? (
                <View style={{ gap: 12 }}>
                    {subFields.map(subField => {
                        const key = subField.path.split('/').at(-1) ?? ''
                        const subValue = record[key]
                        const subLabel = fieldLabelFor(subField, builtIn, say)
                        const isUrl = isUrlField(subField)
                        return (
                            <TextField
                                key={subField.path}
                                label={subLabel}
                                value={typeof subValue === 'string' ? subValue : ''}
                                onChangeText={next => updateKey(subField, next)}
                                editable={!disabled}
                                keyboardType={isUrl ? 'url' : 'default'}
                                autoCapitalize={isUrl ? 'none' : 'sentences'}
                                ltr={isUrl}
                            />
                        )
                    })}
                    {field.path === '/external' ? (
                        <Text
                            style={{
                                color: theme.muted,
                                fontFamily: fontFor(400, locale),
                                fontSize: 13,
                                lineHeight: 18,
                            }}>
                            {say('bluesky_link_card_help')}
                        </Text>
                    ) : null}
                </View>
            ) : null}
            {error !== undefined ? (
                <Text
                    accessibilityLiveRegion="polite"
                    style={{ color: theme.danger, fontFamily: fontFor(400, locale), fontSize: 13 }}>
                    {error}
                </Text>
            ) : null}
        </View>
    )
}

function QuoteUrlField({
    channelId,
    field,
    builtIn,
    value,
    disabled,
    error,
    onChange,
}: {
    readonly channelId: string
    readonly field: TargetEditorField
    readonly builtIn: boolean
    readonly value: unknown
    readonly disabled: boolean
    readonly error?: string
    readonly onChange: (value: unknown | undefined) => void
}) {
    const { say, client, projectId, theme, locale } = useApp()
    const url = typeof value === 'string' ? value : ''

    const loadOwn = useCallback(
        async (signal: AbortSignal) => {
            if (client === null || projectId === null) return []
            const page = await listPublicationsPage(client, projectId, {
                channelId,
                state: 'published',
                sort: 'updated_desc',
                limit: 20,
                includeSummary: false,
                signal,
            })
            return page.publications.filter(item => Boolean(item.externalUrl)).slice(0, 5)
        },
        [client, projectId, channelId]
    )
    const ownQuery = useCachedQuery(
        client === null || projectId === null || disabled
            ? null
            : `project:${projectId}:quote-candidates:${channelId}`,
        loadOwn
    )
    const candidates = (ownQuery.data ?? []).filter(item => item.externalUrl !== url)

    return (
        <View style={{ gap: 10 }}>
            <TextField
                label={fieldLabelFor(field, builtIn, say)}
                value={url}
                onChangeText={next => onChange(next.trim() === '' ? undefined : next.trim())}
                hint={say('quote_target_hint')}
                error={error}
                editable={!disabled}
                keyboardType="url"
                autoCapitalize="none"
                ltr
            />
            {candidates.length > 0 ? (
                <GroupedSection title={say('quote_own_posts')}>
                    {candidates.map(item => {
                        const label =
                            item.sourceExcerpt || item.postTitle || item.externalUrl || item.id
                        return (
                            <Pressable
                                key={item.id}
                                accessibilityRole="button"
                                accessibilityLabel={label}
                                disabled={disabled}
                                onPress={() => onChange(item.externalUrl ?? undefined)}
                                style={({ pressed }) => ({
                                    minHeight: 44,
                                    justifyContent: 'center',
                                    paddingHorizontal: 16,
                                    paddingVertical: 10,
                                    opacity: disabled ? 0.45 : pressed ? 0.65 : 1,
                                })}>
                                <Text
                                    numberOfLines={2}
                                    style={{
                                        color: theme.ink,
                                        fontFamily: fontFor(400, locale),
                                        fontSize: 14,
                                        lineHeight: 19,
                                        ...contentTextStyle(label),
                                    }}>
                                    {label}
                                </Text>
                            </Pressable>
                        )
                    })}
                </GroupedSection>
            ) : null}
            {url !== '' ? (
                <TextAction
                    icon="close"
                    label={say('quote_remove')}
                    disabled={disabled}
                    onPress={() => onChange(undefined)}
                />
            ) : null}
        </View>
    )
}

function UploadConsentField({
    target,
    consentMediaId,
    value,
    disabled,
    error,
    onChange,
}: {
    readonly target: Readonly<Record<string, unknown>>
    readonly consentMediaId: string | null
    readonly value: unknown
    readonly disabled: boolean
    readonly error?: string
    readonly onChange: (value: unknown | undefined) => void
}) {
    const { say, theme, locale } = useApp()
    const token = uploadConsentToken(target, consentMediaId)
    const accepted = token !== null && value === token

    const links = [
        ['https://m.youtube.com/terms', say('youtube_terms')],
        [
            'https://www.youtube.com/howyoutubeworks/policies/community-guidelines/',
            say('youtube_guidelines'),
        ],
        ['https://www.youtube.com/yt/copyright/', say('youtube_copyright')],
        ['https://policies.google.com/privacy', say('youtube_privacy_policy')],
    ] as const

    return (
        <View style={{ gap: 10 }}>
            <Text
                style={{
                    color: theme.muted,
                    fontFamily: fontFor(400, locale),
                    fontSize: 13,
                    lineHeight: 19,
                    ...contentTextStyle(say('youtube_consent_notice')),
                }}>
                {say('youtube_consent_notice')}
            </Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>
                {links.map(([href, label]) => (
                    <Pressable
                        key={href}
                        accessibilityRole="link"
                        accessibilityLabel={label}
                        onPress={() => void Linking.openURL(href)}>
                        <Text
                            style={{
                                color: theme.accent,
                                fontFamily: fontFor(500, locale),
                                fontSize: 13,
                                textDecorationLine: 'underline',
                            }}>
                            {label}
                        </Text>
                    </Pressable>
                ))}
            </View>
            <GroupedSection>
                <SwitchRow
                    label={say('youtube_consent_accept')}
                    value={accepted}
                    disabled={disabled || token === null}
                    onChange={checked => onChange(checked && token !== null ? token : undefined)}
                />
            </GroupedSection>
            {error !== undefined ? (
                <Text
                    accessibilityLiveRegion="polite"
                    style={{ color: theme.danger, fontFamily: fontFor(400, locale), fontSize: 13 }}>
                    {error}
                </Text>
            ) : null}
        </View>
    )
}

/** Says that generated media are attached; only the author turns the network's label on. */
function AiLabelReminder({
    builtIn,
    field,
    target,
    assetIds,
}: {
    readonly builtIn: boolean
    readonly field: TargetEditorField | undefined
    readonly target: Readonly<Record<string, unknown>>
    readonly assetIds: readonly string[]
}) {
    const { say, client, projectId, theme, locale } = useApp()
    const value = field === undefined ? undefined : readTargetField(target, field.path)
    const asks =
        field !== undefined && typeof value !== 'boolean' && projectId !== null && client !== null
    const media = useCachedQuery(
        asks && assetIds.length > 0 ? queryKeys.attachedMedia(projectId, assetIds) : null,
        async () => {
            // A file that cannot be read says nothing about its origin.
            const read = await Promise.allSettled(
                assetIds.map(assetId => getMedia(client!, projectId!, assetId))
            )
            return read.flatMap(result =>
                result.status === 'fulfilled' ? [result.value.asset] : []
            )
        }
    )
    if (field === undefined || !remindsOfAiLabel(field.path, value, media.data ?? [])) return null
    return (
        <Text
            accessibilityLiveRegion="polite"
            style={{
                paddingHorizontal: 4,
                color: theme.muted,
                fontFamily: fontFor(400, locale),
                fontSize: 13,
                lineHeight: 19,
            }}>
            {say('channel_option_ai_media_hint', { label: fieldLabelFor(field, builtIn, say) })}
        </Text>
    )
}
