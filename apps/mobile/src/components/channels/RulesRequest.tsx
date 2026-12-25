import { collectTargetEditorFields } from '@postdot/core'
import {
    builderRecord,
    canCreateJsonBody,
    changeJsonBodyProperty,
    createJsonBody,
    editJsonBodyProperty,
    editMappedRequest,
    editQuery,
    parseRequestStatuses,
    projectJsonBody,
    projectMappedRequest,
    projectQuery,
    requestExtractionKeys,
    requestOutcomeKeys,
    type JsonBodyLeaf,
    type JsonBodyProperty,
    type RequestEdit,
    type RequestOutcomeKey,
} from '@postdot/core/channel-rules'
import { useState } from 'react'
import { Pressable, View } from 'react-native'

import { askName } from '../../lib/ask'
import { requestPart, type Rules } from '../../lib/channel-rules'
import { useApp } from '../../lib/state'
import { studioKey } from '../../lib/studio-messages'
import { SolarIcon } from '../Icon'
import { ActionButton } from '../primitives/ActionButton'
import { Disclosure } from '../primitives/Disclosure'
import { GroupedSection } from '../primitives/GroupedSection'
import { MenuRow } from '../primitives/MenuRow'
import { SettingsRow } from '../primitives/SettingsRow'
import { SwitchRow } from '../primitives/SwitchRow'
import { TextField } from '../primitives/TextField'
import { MutedText } from '../ui'
import { CheckedField, useReport, type Report } from './RuleRows'

interface RequestProps {
    readonly rules: Rules
    readonly disabled: boolean
    readonly report: Report
    readonly onChange: (rules: Rules) => void
}

/** The request a channel of one's own sends, where it sends one. */
export function RulesRequest(props: RequestProps) {
    const { say } = useApp()
    const { rules, disabled, report, onChange } = props
    const request = projectMappedRequest(rules)
    if (request === null) return null

    /** Null once kept. */
    function edit(change: RequestEdit): string | null {
        const result = editMappedRequest(rules, change)
        if (!result.ok)
            return change.kind === 'extraction'
                ? say('request_pointer_invalid')
                : say('request_invalid')
        onChange(result.profile)
        return null
    }
    const query = projectQuery(rules)
    return (
        <Disclosure label={say('request_title')}>
            <View style={{ gap: 16 }}>
                <GroupedSection>
                    <MenuRow
                        label={say('request_method')}
                        value={request.method}
                        disabled={disabled}
                        groups={[
                            (['POST', 'PUT', 'PATCH'] as const).map(value => ({
                                id: value,
                                label: value,
                                selected: value === request.method,
                                onPress: () => void edit({ kind: 'method', value }),
                            })),
                        ]}
                    />
                </GroupedSection>
                {request.segments.map(({ index, value, editable }) => {
                    const label = say('request_segment', { number: index + 1 })
                    return editable ? (
                        <CheckedField
                            key={index}
                            name={`segment-${index}`}
                            label={label}
                            value={String(value)}
                            disabled={disabled}
                            report={report}
                            take={text => edit({ kind: 'segment', index, value: text })}
                        />
                    ) : (
                        <GroupedSection key={index} title={label}>
                            <SettingsRow label={dynamicWord(value, say)} />
                        </GroupedSection>
                    )
                })}
                {query === null ? null : (
                    <Disclosure label={say('request_query')}>
                        <Query {...props} rows={query} />
                    </Disclosure>
                )}
                <Body {...props} />
                <Disclosure label={say('request_responses')}>
                    <Statuses {...props} response={request.response} />
                    {requestExtractionKeys.map(field => {
                        const value = request.response?.[field]
                        return (
                            <CheckedField
                                key={field}
                                name={field}
                                label={say(requestPart(field))}
                                value={typeof value === 'string' ? value : ''}
                                placeholder={
                                    field === 'externalIdPointer' ? '/data/id' : '/data/url'
                                }
                                disabled={disabled}
                                report={report}
                                take={text =>
                                    edit({
                                        kind: 'extraction',
                                        field,
                                        value: text === '' ? undefined : text,
                                    })
                                }
                            />
                        )
                    })}
                </Disclosure>
                <MutedText style={{ paddingHorizontal: 4 }}>{say('request_preserved')}</MutedText>
            </View>
        </Disclosure>
    )
}

function dynamicWord(value: unknown, say: ReturnType<typeof useApp>['say']): string {
    if (builderRecord(value) && value.kind === 'secret') return say('request_secret')
    return say('request_dynamic', {
        path: builderRecord(value) && typeof value.pointer === 'string' ? value.pointer : '-',
    })
}

function Query({
    rules,
    rows,
    disabled,
    onChange,
}: RequestProps & { readonly rows: NonNullable<ReturnType<typeof projectQuery>> }) {
    const { say, t, theme } = useApp()
    const keep = (next: Rules | null) => {
        if (next !== null) onChange(next)
    }
    return (
        <View style={{ gap: 16 }}>
            {rows.map(({ name, value }) =>
                value === null ? (
                    <GroupedSection key={name} title={name}>
                        <SettingsRow label={say('request_query_preserved')} />
                    </GroupedSection>
                ) : (
                    <View
                        key={name}
                        style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 4 }}>
                        <View style={{ flex: 1 }}>
                            <TextField
                                ltr
                                label={name}
                                value={value}
                                editable={!disabled}
                                onChangeText={text => keep(editQuery(rules, name, 'edit', text))}
                            />
                        </View>
                        <Pressable
                            accessibilityRole="button"
                            accessibilityLabel={say('request_query_remove', { name })}
                            disabled={disabled}
                            onPress={() => keep(editQuery(rules, name, 'remove'))}
                            style={({ pressed }) => ({
                                width: 48,
                                height: 52,
                                alignItems: 'center',
                                justifyContent: 'center',
                                opacity: pressed ? 0.6 : 1,
                            })}>
                            <SolarIcon name="trash" color={theme.muted} size={20} />
                        </Pressable>
                    </View>
                )
            )}
            {rows.length >= 64 ? null : (
                <ActionButton
                    variant="secondary"
                    label={say('common_add')}
                    disabled={disabled}
                    onPress={() =>
                        askName(
                            {
                                title: say('request_query_name'),
                                value: '',
                                maxLength: 128,
                                keyboardType: 'url',
                                yes: say('common_add'),
                                no: t('common_cancel'),
                                validate: name =>
                                    editQuery(rules, name, 'add') === null
                                        ? say('request_query_invalid')
                                        : null,
                            },
                            name => keep(editQuery(rules, name, 'add'))
                        )
                    }
                />
            )}
        </View>
    )
}

type Source = 'text' | 'number' | 'boolean' | 'null' | 'content'
const sourceWords = {
    text: studioKey('request_source_text'),
    number: studioKey('request_source_number'),
    boolean: studioKey('request_source_boolean'),
    null: studioKey('request_body_null'),
    content: studioKey('request_source_content'),
}
const sources = Object.keys(sourceWords) as readonly Source[]

function sourceOf(leaf: JsonBodyLeaf): Source {
    if (leaf.kind === 'content') return 'content'
    if (leaf.value === null) return 'null'
    if (typeof leaf.value === 'string') return 'text'
    return typeof leaf.value === 'number' ? 'number' : 'boolean'
}

const firstValues = { text: '', number: 0, boolean: false, null: null } as const
const firstLeaf = (source: Source, pointer: string): JsonBodyLeaf =>
    source === 'content'
        ? { kind: 'content', pointer }
        : { kind: 'literal', value: firstValues[source] }

const JSON_NUMBER = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/u

function Body({ rules, disabled, report, onChange }: RequestProps) {
    const { say, t } = useApp()
    const properties = projectJsonBody(rules)
    const keep = (next: Rules | null) => {
        if (next !== null) onChange(next)
    }
    if (properties === null)
        return canCreateJsonBody(rules) ? (
            <ActionButton
                variant="secondary"
                label={say('request_body_create')}
                disabled={disabled}
                onPress={() => keep(createJsonBody(rules))}
            />
        ) : null
    const add = (name: string) =>
        changeJsonBodyProperty(rules, name, 'add', { kind: 'literal', value: '' })
    return (
        <Disclosure label={say('request_json_body')}>
            <View style={{ gap: 16 }}>
                {properties.map(property => (
                    <Property
                        key={property.name}
                        property={property}
                        rules={rules}
                        disabled={disabled}
                        report={report}
                        onChange={onChange}
                    />
                ))}
                {properties.length >= 64 ? null : (
                    <ActionButton
                        variant="secondary"
                        label={say('common_add')}
                        disabled={disabled}
                        onPress={() =>
                            askName(
                                {
                                    title: say('request_body_property_name'),
                                    value: '',
                                    maxLength: 128,
                                    keyboardType: 'url',
                                    yes: say('common_add'),
                                    no: t('common_cancel'),
                                    validate: name =>
                                        add(name) === null
                                            ? say('request_body_name_invalid')
                                            : null,
                                },
                                name => keep(add(name))
                            )
                        }
                    />
                )}
                <MutedText style={{ paddingHorizontal: 4 }}>
                    {say('request_body_existing')}
                </MutedText>
            </View>
        </Disclosure>
    )
}

/** A field of the body: where its value comes from, then the value. */
function Property({
    property: { name, expression },
    rules,
    disabled,
    report,
    onChange,
}: RequestProps & { readonly property: JsonBodyProperty }) {
    const { say } = useApp()
    if (expression === null)
        return (
            <GroupedSection title={name}>
                <SettingsRow label={say('request_body_preserved')} />
            </GroupedSection>
        )
    const parts = collectTargetEditorFields(rules)
    const source = sourceOf(expression)
    const keep = (next: Rules | null) => {
        if (next !== null) onChange(next)
        return next !== null
    }
    const set = (leaf: JsonBodyLeaf) => keep(editJsonBodyProperty(rules, name, leaf))
    const typed =
        expression.kind === 'literal' &&
        (typeof expression.value === 'string' || typeof expression.value === 'number')
    return (
        <View style={{ gap: 12 }}>
            <GroupedSection title={name}>
                <MenuRow
                    label={say('request_value_source')}
                    value={say(sourceWords[source])}
                    disabled={disabled}
                    groups={[
                        sources.map(id => ({
                            id,
                            label: say(sourceWords[id]),
                            selected: id === source,
                            disabled: id === 'content' && parts.length === 0,
                            onPress: () => {
                                if (id === source) return
                                keep(
                                    changeJsonBodyProperty(
                                        rules,
                                        name,
                                        'replace',
                                        firstLeaf(id, parts[0]?.path ?? '')
                                    )
                                )
                            },
                        })),
                        [
                            {
                                id: 'remove',
                                icon: 'trash',
                                destructive: true,
                                label: say('request_body_remove', { name }),
                                onPress: () =>
                                    void keep(changeJsonBodyProperty(rules, name, 'remove')),
                            },
                        ],
                    ]}
                />
                {expression.kind === 'content' ? (
                    <MenuRow
                        label={say('request_source_content')}
                        value={
                            parts.find(({ path }) => path === expression.pointer)?.label ??
                            expression.pointer
                        }
                        disabled={disabled}
                        groups={[
                            parts.map(({ path, label }) => ({
                                id: path,
                                label,
                                selected: path === expression.pointer,
                                onPress: () => void set({ kind: 'content', pointer: path }),
                            })),
                        ]}
                    />
                ) : null}
                {expression.kind === 'literal' && typeof expression.value === 'boolean' ? (
                    <SwitchRow
                        label={name}
                        value={expression.value}
                        disabled={disabled}
                        onChange={value => void set({ kind: 'literal', value })}
                    />
                ) : null}
            </GroupedSection>
            {typed ? (
                <CheckedField
                    key={source}
                    name={`body-${name}`}
                    label={say(sourceWords[source])}
                    value={String(expression.value)}
                    disabled={disabled}
                    report={report}
                    take={text => {
                        const number = source === 'number'
                        const kept =
                            (!number || JSON_NUMBER.test(text)) &&
                            set({ kind: 'literal', value: number ? Number(text) : text })
                        return kept ? null : say('request_body_invalid')
                    }}
                />
            ) : null}
        </View>
    )
}

/** The codes of each result, checked together: one code belongs to one result. */
function Statuses({
    rules,
    response,
    disabled,
    report,
    onChange,
}: RequestProps & { readonly response: Readonly<Record<string, unknown>> | null }) {
    const { say } = useApp()
    const [typed, setTyped] = useState<Partial<Record<RequestOutcomeKey, string>>>({})
    const [refusal, setRefusal] = useState<{
        readonly key: RequestOutcomeKey
        readonly why: string
    } | null>(null)
    useReport('statuses', refusal === null, report)
    const textOf = (key: RequestOutcomeKey, now = typed) => {
        const codes = response?.[key]
        return now[key] ?? (Array.isArray(codes) ? codes.join(', ') : '')
    }

    function take(key: RequestOutcomeKey, text: string): string | null {
        const next = { ...typed, [key]: text }
        setTyped(next)
        const codes = requestOutcomeKeys.map(
            outcome => [outcome, parseRequestStatuses(textOf(outcome, next))] as const
        )
        if (codes.some(([, list]) => list === null)) return say('request_status_invalid')
        const value = Object.fromEntries(codes) as unknown as Record<RequestOutcomeKey, number[]>
        const result = editMappedRequest(rules, { kind: 'outcomes', value })
        if (!result.ok)
            return result.reason === 'overlap'
                ? say('request_status_overlap')
                : say('request_status_invalid')
        onChange(result.profile)
        return null
    }
    return (
        <>
            {requestOutcomeKeys.map(key => (
                <TextField
                    key={key}
                    ltr
                    label={say(requestPart(key))}
                    value={textOf(key)}
                    editable={!disabled}
                    invalid={refusal !== null}
                    // One reason for the four, where the person is typing.
                    {...(refusal?.key === key ? { error: refusal.why } : {})}
                    onChangeText={text => {
                        const why = take(key, text)
                        setRefusal(why === null ? null : { key, why })
                    }}
                />
            ))}
        </>
    )
}
