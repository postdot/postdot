import {
    assistantBudgetsInputFromCaps,
    assistantUsagePersonName,
    budgetCapFieldsFromSaved,
    budgetCapText,
    parseAssistantBudgetCap,
    sortAssistantUsagePeople,
    type AssistantBudgetCapKey,
} from '@postdot/core/assistant-settings-forms'
import { botsPerPersonMost } from '@postdot/core/bots'
import { useState } from 'react'
import { RefreshControl, ScrollView, Text, View } from 'react-native'
import { KeyboardAvoidingView } from 'react-native-keyboard-controller'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { Page } from '../components/PageState'
import { ActionButton } from '../components/primitives/ActionButton'
import { GroupedSection } from '../components/primitives/GroupedSection'
import { SettingsRow } from '../components/primitives/SettingsRow'
import { SwitchRow } from '../components/primitives/SwitchRow'
import { TextField } from '../components/primitives/TextField'
import { showToast } from '../components/Toast'
import { ErrorBanner } from '../components/ui'
import { isAuthenticationError } from '../lib/api'
import { askName } from '../lib/ask'
import {
    readAssistantUsage,
    saveAssistantBudgets,
    type AssistantUsage,
} from '../lib/assistant-settings'
import { botWords } from '../lib/bots'
import { formatLocaleNumber } from '../lib/dates'
import { formatList } from '../lib/list-format'
import { queryCache, queryKeys } from '../lib/query-cache'
import { useApp } from '../lib/state'
import { studioKey, type StudioMessageKey } from '../lib/studio-messages'
import { contentTextStyle } from '../lib/text-direction'
import { fontFor } from '../lib/theme'
import { useCachedQuery } from '../lib/use-query'
import { useCloseGuard, useUnsavedBack } from '../lib/use-unsaved-back'

const CAP_FIELDS: readonly {
    readonly key: AssistantBudgetCapKey
    readonly label: StudioMessageKey
}[] = [
    {
        key: 'monthlyInstallationTokenCap',
        label: studioKey('assistant_budgets_installation_cap_label'),
    },
    {
        key: 'monthlyUserTokenCap',
        label: studioKey('assistant_budgets_person_cap_label'),
    },
    {
        key: 'perRunTokenCap',
        label: studioKey('assistant_budgets_run_cap_label'),
    },
    {
        key: 'monthlyImageGenerationCap',
        label: studioKey('assistant_budgets_image_cap_label'),
    },
]

/** Monthly assistant token usage, budget caps and the automations kill switch. */
export function AssistantBudgetsScreen({ onClose }: { readonly onClose: () => void }) {
    const { say, connection: server } = useApp()
    const { requestClose, setGuard } = useCloseGuard(onClose)
    const usage = useCachedQuery(server === null ? null : queryKeys.assistantUsage(), () =>
        readAssistantUsage(server!)
    )
    return (
        <Page title={say('assistant_budgets_title')} onClose={requestClose} query={usage}>
            {data => (
                <BudgetsContent
                    usage={data}
                    refreshing={usage.isRefreshing}
                    onRefresh={() => void usage.refresh()}
                    onClose={onClose}
                    setGuard={setGuard}
                />
            )}
        </Page>
    )
}

function BudgetsContent({
    usage,
    refreshing,
    onRefresh,
    onClose,
    setGuard,
}: {
    readonly usage: AssistantUsage
    readonly refreshing: boolean
    readonly onRefresh: () => void
    readonly onClose: () => void
    readonly setGuard: (next: (() => void) | null) => void
}) {
    const { say, theme, locale, connection: server, expireSession } = useApp()
    const insets = useSafeAreaInsets()
    const [caps, setCaps] = useState(() => budgetCapFieldsFromSaved(usage.budgets))
    const [optimisticPaused, setOptimisticPaused] = useState<boolean | null>(null)
    const [capsPending, setCapsPending] = useState(false)
    const [togglePending, setTogglePending] = useState(false)
    const [capsError, setCapsError] = useState<string | null>(null)
    const [toggleError, setToggleError] = useState<string | null>(null)
    const paused = optimisticPaused ?? usage.budgets.automationsPaused

    const parsedCaps = {
        monthlyInstallationTokenCap: parseAssistantBudgetCap(
            caps.monthlyInstallationTokenCap,
            locale
        ),
        monthlyUserTokenCap: parseAssistantBudgetCap(caps.monthlyUserTokenCap, locale),
        perRunTokenCap: parseAssistantBudgetCap(caps.perRunTokenCap, locale),
        monthlyImageGenerationCap: parseAssistantBudgetCap(caps.monthlyImageGenerationCap, locale),
    }
    const invalid = Object.values(parsedCaps).some(value => value === undefined)
    const dirty =
        caps.monthlyInstallationTokenCap !==
            budgetCapText(usage.budgets.monthlyInstallationTokenCap) ||
        caps.monthlyUserTokenCap !== budgetCapText(usage.budgets.monthlyUserTokenCap) ||
        caps.perRunTokenCap !== budgetCapText(usage.budgets.perRunTokenCap) ||
        caps.monthlyImageGenerationCap !== budgetCapText(usage.budgets.monthlyImageGenerationCap)
    const busy = capsPending || togglePending
    // A server from before 0.13 does not say who they are: nobody has left for all that.
    const people = sortAssistantUsagePeople(usage.perUser.filter(({ name }) => name !== undefined))

    useUnsavedBack({ dirty, busy, onClose, setGuard })

    async function saveCaps() {
        const input = assistantBudgetsInputFromCaps(caps, locale)
        if (input === undefined || busy) return
        setCapsPending(true)
        setCapsError(null)
        try {
            const saved = await saveAssistantBudgets(server!, input)
            queryCache.set(queryKeys.assistantUsage(), saved)
            setCaps(budgetCapFieldsFromSaved(saved.budgets))
            showToast(say('assistant_budgets_saved_message'))
        } catch (caught) {
            if (isAuthenticationError(caught)) void expireSession()
            else setCapsError(say('assistant_budgets_save_failed_message'))
        } finally {
            setCapsPending(false)
        }
    }

    async function togglePaused(next: boolean) {
        if (busy) return
        setOptimisticPaused(next)
        setToggleError(null)
        setTogglePending(true)
        try {
            const saved = await saveAssistantBudgets(server!, { automationsPaused: next })
            queryCache.set(queryKeys.assistantUsage(), saved)
            showToast(
                next
                    ? say('assistant_budgets_paused_message')
                    : say('assistant_budgets_resumed_message')
            )
        } catch (caught) {
            if (isAuthenticationError(caught)) void expireSession()
            else setToggleError(say('assistant_budgets_save_failed_message'))
        } finally {
            setOptimisticPaused(null)
            setTogglePending(false)
        }
    }

    // A server from before the bots says nothing of them.
    const most = usage.budgets.botsPerPerson
    const label = say('assistant_budgets_bots_label', { bots: botWords(say).bots })
    const botsLabel = label.charAt(0).toLocaleUpperCase() + label.slice(1)
    async function saveMost(next: number) {
        if (busy || next === most) return
        setTogglePending(true)
        setToggleError(null)
        try {
            const saved = await saveAssistantBudgets(server!, { botsPerPerson: next })
            queryCache.set(queryKeys.assistantUsage(), saved)
            queryCache.invalidate(queryKeys.bots())
        } catch (caught) {
            if (isAuthenticationError(caught)) void expireSession()
            else setToggleError(say('assistant_budgets_save_failed_message'))
        } finally {
            setTogglePending(false)
        }
    }

    const mutedText = (text: string) => (
        <Text
            style={{
                paddingHorizontal: 4,
                color: theme.muted,
                fontFamily: fontFor(400, locale),
                fontSize: 13,
                lineHeight: 18,
            }}>
            {text}
        </Text>
    )

    return (
        <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding">
            <ScrollView
                keyboardShouldPersistTaps="handled"
                refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
                contentContainerStyle={{
                    padding: 20,
                    gap: 24,
                    paddingBottom: insets.bottom + 24,
                }}>
                {mutedText(say('assistant_budgets_description'))}

                <GroupedSection title={say('assistant_budgets_month_label')}>
                    <SettingsRow
                        label={say('assistant_usage_total')}
                        value={formatLocaleNumber(locale, usage.installation.totalTokens)}
                    />
                    <SettingsRow
                        label={say('assistant_usage_input')}
                        value={formatLocaleNumber(locale, usage.installation.inputTokens)}
                    />
                    <SettingsRow
                        label={say('assistant_usage_output')}
                        value={formatLocaleNumber(locale, usage.installation.outputTokens)}
                    />
                    <SettingsRow
                        label={say('assistant_budgets_calls_label')}
                        value={formatLocaleNumber(locale, usage.installation.events)}
                    />
                </GroupedSection>

                {people.length === 0 && usage.perUser.length > 0 ? null : (
                    <GroupedSection title={say('assistant_budgets_people_title')}>
                        {people.length === 0 ? (
                            <Text
                                style={{
                                    paddingHorizontal: 16,
                                    paddingVertical: 14,
                                    color: theme.muted,
                                    fontFamily: fontFor(400, locale),
                                    fontSize: 14,
                                    lineHeight: 20,
                                }}>
                                {say('assistant_budgets_empty')}
                            </Text>
                        ) : (
                            people.map(person => {
                                const displayName = assistantUsagePersonName(
                                    person,
                                    say('shared_former_participant')
                                )
                                return (
                                    <View
                                        key={person.userId}
                                        style={{
                                            flexDirection: 'row',
                                            alignItems: 'center',
                                            gap: 12,
                                            minHeight: 52,
                                            paddingHorizontal: 16,
                                            paddingVertical: 10,
                                        }}>
                                        <Text
                                            numberOfLines={1}
                                            style={{
                                                flex: 1,
                                                color: theme.ink,
                                                fontFamily: fontFor(400, locale),
                                                fontSize: 15,
                                                ...contentTextStyle(displayName),
                                            }}>
                                            {displayName}
                                        </Text>
                                        <Text
                                            style={{
                                                color: theme.muted,
                                                fontFamily: fontFor(500, locale),
                                                fontSize: 14,
                                                fontVariant: ['tabular-nums'],
                                            }}>
                                            {formatList(locale, [
                                                formatLocaleNumber(locale, person.totalTokens),
                                                `${formatLocaleNumber(locale, person.events)} ${say('assistant_budgets_calls_label')}`,
                                            ])}
                                        </Text>
                                    </View>
                                )
                            })
                        )}
                    </GroupedSection>
                )}

                <View style={{ gap: 16 }}>
                    {CAP_FIELDS.map(field => (
                        <TextField
                            key={field.key}
                            label={say(field.label)}
                            placeholder="∞"
                            keyboardType="number-pad"
                            editable={!busy}
                            invalid={parsedCaps[field.key] === undefined}
                            value={caps[field.key]}
                            onChangeText={text => {
                                setCaps(previous => ({ ...previous, [field.key]: text }))
                                setCapsError(null)
                            }}
                        />
                    ))}
                    {invalid ? (
                        <ErrorBanner message={say('assistant_budgets_invalid_message')} />
                    ) : null}
                    {mutedText(say('assistant_budgets_unlimited_hint'))}
                    {usage.monthlyImageGenerationCount === undefined
                        ? null
                        : mutedText(
                              say('assistant_budgets_image_count_message', {
                                  count: formatLocaleNumber(
                                      locale,
                                      usage.monthlyImageGenerationCount
                                  ),
                              })
                          )}
                    {capsError === null ? null : <ErrorBanner message={capsError} />}
                    <ActionButton
                        label={say('common_save')}
                        loading={capsPending}
                        disabled={busy || !dirty || invalid}
                        onPress={() => void saveCaps()}
                    />
                </View>

                <View style={{ gap: 10 }}>
                    <GroupedSection>
                        {most === undefined ? null : (
                            <SettingsRow
                                label={botsLabel}
                                value={formatLocaleNumber(locale, most)}
                                disabled={busy}
                                onPress={() =>
                                    askName(
                                        {
                                            title: botsLabel,
                                            detail: say('assistant_budgets_bots_note'),
                                            value: String(most),
                                            maxLength: 2,
                                            keyboardType: 'number',
                                            yes: say('common_save'),
                                            no: say('common_cancel'),
                                            validate: typed =>
                                                /^[1-9]\d?$/u.test(typed) &&
                                                Number(typed) <= botsPerPersonMost
                                                    ? null
                                                    : say('settings_limits_out_of_range'),
                                        },
                                        typed => void saveMost(Number(typed))
                                    )
                                }
                            />
                        )}
                        <SwitchRow
                            label={say('assistant_budgets_pause_label')}
                            hint={say('assistant_budgets_pause_description')}
                            value={paused}
                            disabled={busy}
                            onChange={next => void togglePaused(next)}
                        />
                    </GroupedSection>
                    {toggleError === null ? null : <ErrorBanner message={toggleError} />}
                </View>
            </ScrollView>
        </KeyboardAvoidingView>
    )
}
