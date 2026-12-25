import {
    editBuilderField,
    projectBuilderFields,
    setBuilderTitleMode,
    type BuilderEdit,
    type BuilderField,
    type BuilderTitleMode,
} from '@postdot/core/channel-rules'
import { useRef } from 'react'
import { View } from 'react-native'

import {
    acceptedWord,
    families,
    partLines,
    partTitle,
    reasonWord,
    textFormats,
    type Rules,
} from '../../lib/channel-rules'
import { formatLocaleNumber } from '../../lib/dates'
import { formatList } from '../../lib/list-format'
import { useApp } from '../../lib/state'
import { Disclosure } from '../primitives/Disclosure'
import { GroupedSection } from '../primitives/GroupedSection'
import { MenuRow } from '../primitives/MenuRow'
import { SettingsRow } from '../primitives/SettingsRow'
import { SwitchRow } from '../primitives/SwitchRow'
import { showToast } from '../Toast'
import { MutedText } from '../ui'
import { AmountRow, type Report } from './RuleRows'

/** What a post may hold on this channel: a section for each of its parts. */
export function RulesParts({
    rules,
    disabled,
    report,
    onChange,
}: {
    readonly rules: Rules
    readonly disabled: boolean
    readonly report: Report
    readonly onChange: (rules: Rules) => void
}) {
    const { say } = useApp()
    const fields = projectBuilderFields(rules)
    // The platform decides on everything at once: said once, over what can only be read.
    const platform = fields.length > 0 && fields.every(({ reason }) => reason === 'provider')
    const headline = fields.find(({ semantic }) => semantic === 'headline')
    const withTitle = useRef<Rules | null>(null)
    const lastFiles = useRef<Record<string, number>>({})

    function take(result: ReturnType<typeof editBuilderField>) {
        if (result.ok) onChange(result.profile)
        else
            showToast(
                say(
                    result.reason === 'bounds'
                        ? 'builder_invalid_number'
                        : reasonWord(result.reason)
                )
            )
    }
    const edit = (field: BuilderField, change: BuilderEdit) =>
        take(editBuilderField(rules, field.id, change))

    const titleModes: Readonly<Record<BuilderTitleMode, string>> = {
        absent: say('builder_title_absent'),
        optional: say('builder_optional'),
        required: say('builder_required'),
    }
    const titleMode =
        headline === undefined ? 'absent' : headline.required ? 'required' : 'optional'
    const titleRow = (
        <MenuRow
            label={say('builder_title')}
            value={titleModes[titleMode]}
            disabled={disabled}
            groups={[
                (['absent', 'optional', 'required'] as const).map(mode => ({
                    id: mode,
                    label: titleModes[mode],
                    selected: mode === titleMode,
                    onPress: () => {
                        if (mode === titleMode) return
                        // Its limits come back with it.
                        if (mode === 'absent') withTitle.current = rules
                        take(setBuilderTitleMode(rules, mode, withTitle.current))
                    },
                })),
            ]}
        />
    )

    const ordered = [
        ...fields.filter(({ semantic }) => semantic === 'headline'),
        ...fields.filter(({ semantic }) => semantic !== 'headline' && semantic !== 'language'),
        ...fields.filter(({ semantic }) => semantic === 'language'),
    ]
    return (
        <View style={{ gap: 24 }}>
            {platform ? (
                <MutedText style={{ paddingHorizontal: 4 }}>{say('builder_provider')}</MutedText>
            ) : null}
            {fields.length === 0 ? (
                <MutedText style={{ paddingHorizontal: 4 }}>{say('builder_complex')}</MutedText>
            ) : null}
            {headline === undefined && !platform && fields.length > 0 ? (
                <GroupedSection>{titleRow}</GroupedSection>
            ) : null}
            {ordered.map(field => {
                const title = partTitle(rules, field, say)
                const part =
                    field.reason === undefined ? (
                        <EditedPart
                            field={field}
                            title={
                                // The first row, or what opens it, already says it.
                                field.semantic === 'language' || field.semantic === 'headline'
                                    ? undefined
                                    : title
                            }
                            titleRow={field.semantic === 'headline' ? titleRow : null}
                            disabled={disabled}
                            report={report}
                            onChange={change => {
                                if (field.kind === 'media' && change.maximum)
                                    lastFiles.current[field.id] = change.maximum
                                edit(field, change)
                            }}
                            onAllow={allowed =>
                                edit(field, {
                                    maximum: allowed ? (lastFiles.current[field.id] ?? 4) : 0,
                                })
                            }
                        />
                    ) : (
                        <ReadPart
                            field={field}
                            title={field.semantic === 'language' ? undefined : title}
                            why={platform ? null : say(reasonWord(field.reason))}
                        />
                    )
                return field.semantic === 'language' ? (
                    <Disclosure key={field.id} label={title}>
                        <MutedText style={{ paddingHorizontal: 4 }}>
                            {say('builder_language_hint')}
                        </MutedText>
                        {part}
                    </Disclosure>
                ) : (
                    <View key={field.id}>{part}</View>
                )
            })}
        </View>
    )
}

/** Limits nobody changes here. */
function ReadPart({
    field,
    title,
    why,
}: {
    readonly field: BuilderField
    readonly title: string | undefined
    readonly why: string | null
}) {
    const { say, locale } = useApp()
    return (
        <View style={{ gap: 8 }}>
            <GroupedSection {...(title === undefined ? {} : { title })}>
                {partLines(field, say, value => formatLocaleNumber(locale, value)).map(line => (
                    <SettingsRow key={line.key} label={line.label} value={line.value} />
                ))}
            </GroupedSection>
            {why === null ? null : <MutedText style={{ paddingHorizontal: 4 }}>{why}</MutedText>}
        </View>
    )
}

function EditedPart({
    field,
    title,
    titleRow,
    disabled,
    report,
    onChange,
    onAllow,
}: {
    readonly field: BuilderField
    readonly title: string | undefined
    readonly titleRow: React.ReactNode
    readonly disabled: boolean
    readonly report: Report
    readonly onChange: (change: BuilderEdit) => void
    readonly onAllow: (allowed: boolean) => void
}) {
    const { say, locale } = useApp()
    const files = field.kind === 'media'
    const open = !files || field.maximum > 0
    /** Several can be chosen, never none. */
    const choices = (
        all: readonly string[],
        chosen: readonly string[],
        set: (next: readonly string[]) => void
    ) => [
        all.map(id => {
            const selected = chosen.includes(id)
            return {
                id,
                label: acceptedWord(id, say),
                selected,
                disabled: selected && chosen.length === 1,
                onPress: () => set(selected ? chosen.filter(item => item !== id) : [...chosen, id]),
            }
        }),
    ]
    const words = (values: readonly string[]) =>
        formatList(
            locale,
            values.map(value => acceptedWord(value, say))
        )
    const platformLimit =
        field.maxWeightedLength !== undefined
            ? say('builder_weighted', { count: field.maxWeightedLength })
            : field.maxGraphemes !== undefined
              ? say('builder_graphemes', { count: field.maxGraphemes })
              : null
    return (
        <View style={{ gap: 8 }}>
            <GroupedSection {...(title === undefined ? {} : { title })}>
                {titleRow}
                {files ? (
                    <SwitchRow
                        label={say('builder_media_allowed')}
                        value={open}
                        disabled={disabled || field.minimum > 0}
                        onChange={onAllow}
                    />
                ) : titleRow === null ? (
                    <SwitchRow
                        label={say('builder_required')}
                        value={field.required}
                        disabled={disabled}
                        onChange={required => onChange({ required })}
                    />
                ) : null}
                {open ? (
                    <AmountRow
                        name={`${field.id}-maximum`}
                        label={files ? say('builder_max_files') : say('builder_max_length')}
                        unit={files ? say('builder_unit_files') : say('builder_unit_characters')}
                        value={field.maximum}
                        // No file at all is what the switch is for.
                        minimum={Math.max(field.minimum, 1)}
                        disabled={disabled}
                        report={report}
                        onChange={maximum => {
                            if (maximum !== null) onChange({ maximum })
                        }}
                    />
                ) : null}
                {files && open ? (
                    <MenuRow
                        label={say('builder_media_types')}
                        detail={words(field.families)}
                        disabled={disabled || !field.familiesEditable}
                        groups={choices(families, field.families, next =>
                            onChange({ families: next })
                        )}
                    />
                ) : null}
                {files && open ? (
                    <AmountRow
                        name={`${field.id}-bytes`}
                        label={say('builder_max_bytes')}
                        unit="MB"
                        value={field.maxBytes === undefined ? null : field.maxBytes / 1_000_000}
                        minimum={0.000001}
                        decimals
                        optional
                        disabled={disabled}
                        report={report}
                        onChange={size =>
                            onChange({
                                maxBytes: size === null ? null : Math.round(size * 1_000_000),
                            })
                        }
                    />
                ) : null}
                {files || field.semantic === 'language' ? null : (
                    <MenuRow
                        label={say('builder_formats')}
                        detail={words(field.formats)}
                        disabled={disabled}
                        groups={choices(textFormats, field.formats, next =>
                            onChange({ formats: next })
                        )}
                    />
                )}
            </GroupedSection>
            {platformLimit === null ? null : (
                <MutedText style={{ paddingHorizontal: 4 }}>{platformLimit}</MutedText>
            )}
        </View>
    )
}
