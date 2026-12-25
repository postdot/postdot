import {
    countGraphemes,
    initialPollValue,
    type TargetEditorField,
    type TargetPollSpec,
} from '@postdot/core'
import { Pressable, Text, View } from 'react-native'

import { formatLocaleNumber } from '../../lib/dates'
import { useApp } from '../../lib/state'
import { fontFor } from '../../lib/theme'
import { SolarIcon } from '../Icon'
import { GroupedSection } from '../primitives/GroupedSection'
import type { MenuItem } from '../primitives/menu-types'
import { MenuRow } from '../primitives/MenuRow'
import { SwitchRow } from '../primitives/SwitchRow'
import { TextField } from '../primitives/TextField'
import { formatPollDuration } from './field-labels'
import { TextAction } from './TextAction'

const NO_CLOSING = '__none__'

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * Schema-driven poll editor that grows its options in place. Works for every
 * poll schema (options/choices/answers, optional question, duration unit, flags).
 */
export function PollField({
    field,
    spec,
    value,
    mediaCount,
    disabled,
    error,
    onChange,
}: {
    readonly field: TargetEditorField
    readonly spec: TargetPollSpec
    readonly value: unknown
    readonly mediaCount: number
    readonly disabled: boolean
    readonly error?: string
    readonly onChange: (value: unknown | undefined) => void
}) {
    const { say, theme, locale } = useApp()
    const enabled = value !== undefined
    const record = isRecord(value) ? value : {}
    const rawOptions = record[spec.optionsKey]
    const options =
        Array.isArray(rawOptions) && rawOptions.every(item => typeof item === 'string')
            ? rawOptions
            : Array.from({ length: Math.max(2, spec.minOptions) }, () => '')
    const question =
        spec.questionKey !== null && typeof record[spec.questionKey] === 'string'
            ? (record[spec.questionKey] as string)
            : ''
    const duration =
        spec.durationKey !== null && typeof record[spec.durationKey] === 'number'
            ? (record[spec.durationKey] as number)
            : undefined
    const multiple = spec.multipleKey !== null && record[spec.multipleKey] === true
    const hideTotals = spec.hideTotalsKey !== null && record[spec.hideTotalsKey] === true

    const patch = (changes: Record<string, unknown>) => {
        const next: Record<string, unknown> = {
            ...record,
            [spec.optionsKey]: options,
            ...(spec.questionKey === null ? {} : { [spec.questionKey]: question }),
            ...(spec.durationKey !== null && spec.durationRequired
                ? {
                      [spec.durationKey]:
                          duration ?? spec.defaultDuration ?? spec.offeredDurations[0],
                  }
                : {}),
            ...changes,
        }
        // Optional keys cleared to undefined are removed cleanly so the schema accepts the payload.
        for (const [key, entry] of Object.entries(next)) {
            if (entry === undefined) delete next[key]
        }
        onChange(next)
    }

    const optionLength = (text: string) =>
        spec.uniqueOptions && spec.hideTotalsKey !== null ? countGraphemes(text) : text.length

    const durationChoices = [
        ...new Set([...spec.offeredDurations, ...(duration === undefined ? [] : [duration])]),
    ].sort((left, right) => left - right)

    const durationMenuItems: MenuItem[] = [
        ...(!spec.durationRequired
            ? [
                  {
                      id: NO_CLOSING,
                      label: say('telegram_poll_no_closing'),
                      selected: duration === undefined,
                      onPress: () => {
                          if (spec.durationKey !== null) patch({ [spec.durationKey]: undefined })
                      },
                  },
              ]
            : []),
        ...durationChoices.map(choice => ({
            id: String(choice),
            label: formatPollDuration(choice, spec.durationUnit, locale, say),
            selected: duration === choice,
            onPress: () => {
                if (spec.durationKey !== null) patch({ [spec.durationKey]: choice })
            },
        })),
    ]

    const currentDurationLabel =
        duration === undefined
            ? say('telegram_poll_no_closing')
            : formatPollDuration(duration, spec.durationUnit, locale, say)

    const mediaConflict = enabled && spec.excludesMedia && mediaCount > 0

    return (
        <View style={{ gap: 12 }}>
            <GroupedSection>
                <SwitchRow
                    label={say('poll_add')}
                    value={enabled}
                    disabled={disabled}
                    onChange={checked => onChange(checked ? initialPollValue(spec) : undefined)}
                />
            </GroupedSection>

            {enabled ? (
                <View style={{ gap: 12 }}>
                    {spec.excludesMedia ? (
                        <Text
                            style={{
                                color: mediaConflict ? theme.danger : theme.muted,
                                fontFamily: fontFor(400, locale),
                                fontSize: 13,
                                lineHeight: 18,
                            }}>
                            {say('poll_no_media')}
                        </Text>
                    ) : null}

                    {spec.questionKey === null && !spec.durationRequired ? (
                        <Text
                            style={{
                                color: theme.muted,
                                fontFamily: fontFor(400, locale),
                                fontSize: 13,
                                lineHeight: 18,
                            }}>
                            {say('telegram_poll_question_hint')}
                        </Text>
                    ) : null}

                    {spec.questionKey !== null ? (
                        <TextField
                            label={say('discord_poll_question_label')}
                            value={question}
                            onChangeText={next => patch({ [spec.questionKey!]: next })}
                            editable={!disabled}
                            autoCapitalize="sentences"
                            invalid={
                                spec.maxQuestionLength !== null &&
                                question.length > spec.maxQuestionLength
                            }
                            hint={
                                spec.maxQuestionLength !== null
                                    ? `${formatLocaleNumber(locale, question.length)} / ${formatLocaleNumber(locale, spec.maxQuestionLength)}`
                                    : undefined
                            }
                        />
                    ) : null}

                    {options.map((option, index) => {
                        const number = formatLocaleNumber(locale, index + 1)
                        const count = optionLength(option)
                        const over = spec.maxOptionLength !== null && count > spec.maxOptionLength
                        return (
                            <View
                                key={`${field.path}-opt-${index}`}
                                style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 6 }}>
                                <View style={{ flex: 1 }}>
                                    <TextField
                                        label={say('poll_option', { number })}
                                        value={option}
                                        onChangeText={next =>
                                            patch({
                                                [spec.optionsKey]: options.map((entry, at) =>
                                                    at === index ? next : entry
                                                ),
                                            })
                                        }
                                        editable={!disabled}
                                        autoCapitalize="sentences"
                                        invalid={over}
                                        hint={
                                            spec.maxOptionLength !== null
                                                ? `${formatLocaleNumber(locale, count)} / ${formatLocaleNumber(locale, spec.maxOptionLength)}`
                                                : undefined
                                        }
                                    />
                                </View>
                                {options.length > spec.minOptions ? (
                                    <Pressable
                                        accessibilityRole="button"
                                        accessibilityLabel={say('poll_remove_option', { number })}
                                        disabled={disabled}
                                        onPress={() =>
                                            patch({
                                                [spec.optionsKey]: options.filter(
                                                    (_, at) => at !== index
                                                ),
                                            })
                                        }
                                        style={({ pressed }) => ({
                                            width: 44,
                                            height: 52,
                                            marginBottom: spec.maxOptionLength !== null ? 24 : 0,
                                            alignItems: 'center',
                                            justifyContent: 'center',
                                            opacity: disabled ? 0.4 : pressed ? 0.6 : 1,
                                        })}>
                                        <SolarIcon name="close" color={theme.muted} size={18} />
                                    </Pressable>
                                ) : null}
                            </View>
                        )
                    })}

                    {options.length < spec.maxOptions ? (
                        <TextAction
                            icon="plus"
                            label={say('poll_add_option')}
                            disabled={disabled}
                            onPress={() => patch({ [spec.optionsKey]: [...options, ''] })}
                        />
                    ) : null}

                    {spec.durationKey !== null ||
                    spec.multipleKey !== null ||
                    spec.hideTotalsKey !== null ? (
                        <GroupedSection>
                            {spec.durationKey !== null ? (
                                <MenuRow
                                    label={say('poll_duration')}
                                    value={currentDurationLabel}
                                    groups={[durationMenuItems]}
                                />
                            ) : null}
                            {spec.multipleKey !== null ? (
                                <SwitchRow
                                    label={say('poll_multiple')}
                                    value={multiple}
                                    disabled={disabled}
                                    onChange={checked =>
                                        patch({
                                            [spec.multipleKey!]:
                                                !spec.durationRequired && !checked
                                                    ? undefined
                                                    : checked,
                                        })
                                    }
                                />
                            ) : null}
                            {spec.hideTotalsKey !== null ? (
                                <SwitchRow
                                    label={say('poll_hide_totals')}
                                    value={hideTotals}
                                    disabled={disabled}
                                    onChange={checked => patch({ [spec.hideTotalsKey!]: checked })}
                                />
                            ) : null}
                        </GroupedSection>
                    ) : null}
                </View>
            ) : null}

            {error !== undefined ? (
                <Text
                    accessibilityLiveRegion="polite"
                    style={{
                        color: theme.danger,
                        fontFamily: fontFor(400, locale),
                        fontSize: 13,
                    }}>
                    {error}
                </Text>
            ) : null}
        </View>
    )
}
