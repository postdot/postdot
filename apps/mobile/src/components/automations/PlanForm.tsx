import type { Channel } from '@postdot/client'
import { useState } from 'react'
import { Pressable, ScrollView, Text, TextInput, View } from 'react-native'
import { KeyboardAvoidingView } from 'react-native-keyboard-controller'

import {
    automationActions,
    automationEvents,
    planProblem,
    settledPlan,
    type AutomationPlan,
    type AutomationTrigger,
} from '../../lib/automations'
import { weekdayLabels } from '../../lib/dates'
import { useApp } from '../../lib/state'
import { contentTextStyle } from '../../lib/text-direction'
import { fontFor, RADIUS_SM } from '../../lib/theme'
import { ChoiceRow } from '../ChoiceRow'
import { ActionButton } from '../primitives/ActionButton'
import { TextField } from '../primitives/TextField'
import { TimeRow } from '../TimeRow'
import { ErrorBanner, MutedText } from '../ui'

/** Monday first; the server counts Sunday as 0. */
const WEEK = [1, 2, 3, 4, 5, 6, 0]

/** What the agent has to do, when, and what it may touch. */
export function PlanForm({
    initial,
    channels,
    submitLabel,
    busy,
    error,
    onSubmit,
}: {
    readonly initial: AutomationPlan
    readonly channels: readonly Pick<Channel, 'id' | 'name'>[]
    readonly submitLabel: string
    readonly busy: boolean
    readonly error: string | null
    readonly onSubmit: (plan: AutomationPlan) => void
}) {
    const { say, theme, locale, projectTimeZone } = useApp()
    const [plan, setPlan] = useState(initial)
    const [problem, setProblem] = useState<string | null>(null)
    const change = (next: Partial<AutomationPlan>) => {
        setProblem(null)
        setPlan(current => ({ ...current, ...next }))
    }
    const schedule = plan.schedule ?? {
        daysOfWeek: [],
        hour: 9,
        minute: 0,
        timeZone: projectTimeZone,
    }
    const days = weekdayLabels(locale, 'UTC')
    const triggers: readonly (readonly [AutomationTrigger, string])[] = [
        ['manual', say('automations_trigger_manual_label')],
        ['schedule', say('automations_trigger_schedule_label')],
        ['event', say('automations_trigger_event_label')],
    ]
    const heading = (text: string) => (
        <Text
            accessibilityRole="header"
            style={{
                paddingTop: 12,
                color: theme.ink,
                fontFamily: fontFor(600, locale),
                fontSize: 15,
            }}>
            {text}
        </Text>
    )

    function submit() {
        const missing = planProblem(plan)
        if (missing === null) onSubmit(settledPlan(plan))
        else setProblem(say(missing))
    }

    return (
        <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding">
            <ScrollView
                keyboardShouldPersistTaps="handled"
                contentContainerStyle={{ padding: 20, paddingTop: 4, paddingBottom: 48, gap: 10 }}>
                <TextField
                    label={say('automations_name_label')}
                    value={plan.name}
                    onChangeText={name => change({ name })}
                    placeholder={say('automations_name_placeholder')}
                    autoCapitalize="sentences"
                    editable={!busy}
                />
                {heading(say('automations_mission_label'))}
                <TextInput
                    accessibilityLabel={say('automations_mission_label')}
                    value={plan.instructions}
                    onChangeText={instructions => change({ instructions })}
                    placeholder={say('automations_mission_placeholder')}
                    placeholderTextColor={theme.muted}
                    editable={!busy}
                    multiline
                    maxLength={8_000}
                    style={{
                        minHeight: 120,
                        padding: 14,
                        borderRadius: RADIUS_SM,
                        backgroundColor: theme.recessed,
                        color: theme.ink,
                        fontFamily: fontFor(400, locale),
                        fontSize: 16,
                        lineHeight: 23,
                        textAlignVertical: 'top',
                        ...contentTextStyle(
                            plan.instructions || say('automations_mission_placeholder')
                        ),
                    }}
                />
                {heading(say('automations_trigger_label'))}
                <View accessibilityRole="radiogroup">
                    {triggers.map(([kind, label]) => (
                        <ChoiceRow
                            key={kind}
                            only
                            label={label}
                            checked={plan.triggerKind === kind}
                            disabled={busy}
                            onPress={() => change({ triggerKind: kind })}
                        />
                    ))}
                </View>
                {plan.triggerKind === 'schedule' ? (
                    <View style={{ gap: 10 }}>
                        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                            {WEEK.map((day, index) => {
                                const chosen = schedule.daysOfWeek.includes(day)
                                return (
                                    <Pressable
                                        key={day}
                                        accessibilityRole="checkbox"
                                        accessibilityState={{ checked: chosen, disabled: busy }}
                                        disabled={busy}
                                        onPress={() =>
                                            change({
                                                schedule: {
                                                    ...schedule,
                                                    daysOfWeek: chosen
                                                        ? schedule.daysOfWeek.filter(
                                                              value => value !== day
                                                          )
                                                        : [...schedule.daysOfWeek, day],
                                                },
                                            })
                                        }
                                        style={({ pressed }) => ({
                                            minWidth: 48,
                                            minHeight: 44,
                                            alignItems: 'center',
                                            justifyContent: 'center',
                                            paddingHorizontal: 10,
                                            borderRadius: RADIUS_SM,
                                            backgroundColor: chosen ? theme.action : theme.recessed,
                                            opacity: pressed ? 0.7 : 1,
                                        })}>
                                        <Text
                                            style={{
                                                color: chosen ? theme.actionInk : theme.ink,
                                                fontFamily: fontFor(500, locale),
                                                fontSize: 14,
                                            }}>
                                            {days[index]}
                                        </Text>
                                    </Pressable>
                                )
                            })}
                        </View>
                        <TimeRow
                            label={say('automations_time_label')}
                            hour={schedule.hour}
                            minute={schedule.minute}
                            disabled={busy}
                            onChange={(hour, minute) =>
                                change({ schedule: { ...schedule, hour, minute } })
                            }
                        />
                        <MutedText>
                            {say('automations_timezone_note', { timeZone: schedule.timeZone })}
                        </MutedText>
                    </View>
                ) : null}
                {plan.triggerKind === 'event' ? (
                    <View accessibilityRole="radiogroup" style={{ paddingStart: 34 }}>
                        {automationEvents.map(([kind, label]) => (
                            <ChoiceRow
                                key={kind}
                                only
                                label={say(label)}
                                checked={plan.eventKind === kind}
                                disabled={busy}
                                onPress={() => change({ eventKind: kind })}
                            />
                        ))}
                    </View>
                ) : null}
                {heading(say('automations_permissions_label'))}
                <View>
                    {automationActions.map(([action, label]) => {
                        const granted = plan.allowedActions.includes(action)
                        return (
                            <ChoiceRow
                                key={action}
                                label={say(label)}
                                checked={granted}
                                disabled={busy}
                                onPress={() =>
                                    change({
                                        allowedActions: granted
                                            ? plan.allowedActions.filter(item => item !== action)
                                            : [...plan.allowedActions, action],
                                    })
                                }
                            />
                        )
                    })}
                </View>
                {plan.allowedActions.includes('publish') ? (
                    <Text
                        accessibilityLiveRegion="polite"
                        style={{
                            color: theme.attention,
                            fontFamily: fontFor(500, locale),
                            fontSize: 14,
                            lineHeight: 20,
                        }}>
                        {say('automations_publish_warning')}
                    </Text>
                ) : null}
                {heading(say('automations_channels_label'))}
                <View>
                    <ChoiceRow
                        label={say('automations_channels_all_label')}
                        checked={plan.channelIds === null}
                        disabled={busy}
                        onPress={() =>
                            change({
                                channelIds:
                                    plan.channelIds === null ? channels.map(({ id }) => id) : null,
                            })
                        }
                    />
                    {plan.channelIds === null
                        ? null
                        : channels.map(({ id, name }) => {
                              const ids = plan.channelIds ?? []
                              const chosen = ids.includes(id)
                              return (
                                  <View key={id} style={{ paddingStart: 34 }}>
                                      <ChoiceRow
                                          label={name}
                                          checked={chosen}
                                          disabled={busy}
                                          onPress={() =>
                                              change({
                                                  channelIds: chosen
                                                      ? ids.filter(item => item !== id)
                                                      : [...ids, id],
                                              })
                                          }
                                      />
                                  </View>
                              )
                          })}
                </View>
                <TextField
                    label={say('automations_max_actions_label')}
                    value={plan.maxActionsPerRun === 0 ? '' : String(plan.maxActionsPerRun)}
                    onChangeText={text =>
                        change({
                            maxActionsPerRun: Number(text.replaceAll(/\D/gu, '').slice(0, 4)),
                        })
                    }
                    editable={!busy}
                />
                {(problem ?? error) === null ? null : <ErrorBanner message={(problem ?? error)!} />}
                <ActionButton label={submitLabel} loading={busy} disabled={busy} onPress={submit} />
            </ScrollView>
        </KeyboardAvoidingView>
    )
}
