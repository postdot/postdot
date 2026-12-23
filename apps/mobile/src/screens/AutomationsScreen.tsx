import type { Channel } from '@postdot/client'
import { useEffect, useState } from 'react'
import { BackHandler, FlatList, Pressable, RefreshControl, Text, View } from 'react-native'

import { PlanForm } from '../components/automations/PlanForm'
import { SolarIcon } from '../components/Icon'
import { Page } from '../components/PageState'
import { ActionButton } from '../components/primitives/ActionButton'
import { BottomSheet } from '../components/primitives/BottomSheet'
import { SettingsRow } from '../components/primitives/SettingsRow'
import { showToast } from '../components/Toast'
import { ConfirmSubject, EmptyState, ErrorBanner, LoadingRow, MutedText } from '../components/ui'
import { isAuthenticationError, isTimeoutError, listChannels } from '../lib/api'
import {
    automationActions,
    automationEvents,
    deleteAutomation,
    listAutomations,
    listRuns,
    newPlan,
    runAutomation,
    runRefusal,
    runWords,
    saveAutomation,
    setAutomationPaused,
    type Automation,
    type AutomationPlan,
} from '../lib/automations'
import { formatDateTime, formatTimeOnly, weekdayLabels } from '../lib/dates'
import { formatList } from '../lib/list-format'
import { queryCache, queryKeys } from '../lib/query-cache'
import { useApp } from '../lib/state'
import { contentTextStyle } from '../lib/text-direction'
import { fontFor } from '../lib/theme'
import { useCachedQuery } from '../lib/use-query'

/** What the server writes when a person pauses it: there is nothing more to say. */
const PAUSED_BY_HAND = 'Paused by hand.'

interface Automations {
    readonly automations: readonly Automation[]
    readonly canManage: boolean
    readonly channels: readonly Channel[]
}

/** The jobs the agent does for the project, by itself or when asked. */
export function AutomationsScreen({ onClose }: { readonly onClose: () => void }) {
    const { say, t, theme, locale, client, projectId, projectTimeZone, expireSession } = useApp()
    const [openedId, setOpenedId] = useState<string | null>(null)
    const [editing, setEditing] = useState<Automation | 'new' | null>(null)
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const query = useCachedQuery(
        projectId === null ? null : queryKeys.automations(projectId),
        async (signal): Promise<Automations | null> => {
            if (client === null || projectId === null) return null
            const [list, channels] = await Promise.all([
                listAutomations(client, projectId),
                listChannels(client, projectId, signal),
            ])
            return { ...list, channels: channels.filter(({ state }) => state === 'active') }
        }
    )
    const opened = query.data?.automations.find(({ id }) => id === openedId) ?? null

    useEffect(() => {
        if (editing === null) return
        const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
            setEditing(null)
            return true
        })
        return () => subscription.remove()
    }, [editing])

    function edit(target: Automation | 'new') {
        setOpenedId(null)
        setError(null)
        setEditing(target)
    }

    async function save(plan: AutomationPlan) {
        if (client === null || projectId === null || editing === null || busy) return
        setBusy(true)
        setError(null)
        try {
            await saveAutomation(client, projectId, editing === 'new' ? null : editing.id, plan)
            queryCache.invalidate(queryKeys.automations(projectId))
            showToast(
                editing === 'new'
                    ? say('automations_created_message')
                    : say('automations_updated_message')
            )
            setEditing(null)
        } catch (caught) {
            if (isAuthenticationError(caught)) void expireSession()
            else setError(t('pub_action_failed'))
        } finally {
            setBusy(false)
        }
    }

    if (editing !== null && query.data != null)
        return (
            <Page
                title={
                    editing === 'new'
                        ? say('automations_create_title')
                        : say('automations_edit_title')
                }
                onClose={() => setEditing(null)}
                query={query}>
                {({ channels }) => (
                    <PlanForm
                        initial={
                            editing === 'new'
                                ? newPlan(projectTimeZone)
                                : { ...editing, schedule: editing.schedule ?? null }
                        }
                        channels={channels}
                        submitLabel={
                            editing === 'new'
                                ? say('automations_create_submit_button')
                                : say('common_save')
                        }
                        busy={busy}
                        error={error}
                        onSubmit={plan => void save(plan)}
                    />
                )}
            </Page>
        )

    return (
        <>
            <Page
                title={say('automations_title')}
                onClose={onClose}
                query={query}
                {...(query.data?.canManage === true
                    ? {
                          action: {
                              icon: 'plus' as const,
                              label: say('automations_create_button'),
                              onPress: () => edit('new'),
                          },
                      }
                    : {})}>
                {({ automations }) => (
                    <FlatList
                        data={automations}
                        keyExtractor={({ id }) => id}
                        contentContainerStyle={{ paddingBottom: 48 }}
                        refreshControl={
                            <RefreshControl
                                refreshing={query.isRefreshing}
                                onRefresh={() => void query.refresh()}
                                tintColor={theme.action}
                            />
                        }
                        ListEmptyComponent={
                            <EmptyState
                                icon="restart"
                                title={say('automations_title')}
                                description={say('automations_description')}
                            />
                        }
                        renderItem={({ item }) => (
                            <Pressable
                                accessibilityRole="button"
                                onPress={() => setOpenedId(item.id)}
                                style={({ pressed }) => ({
                                    gap: 3,
                                    minHeight: 72,
                                    justifyContent: 'center',
                                    paddingHorizontal: 20,
                                    paddingVertical: 12,
                                    backgroundColor: pressed ? theme.recessed : 'transparent',
                                })}>
                                <Text
                                    numberOfLines={1}
                                    style={{
                                        color: theme.ink,
                                        fontFamily: fontFor(600, locale),
                                        fontSize: 15,
                                        ...contentTextStyle(item.name),
                                    }}>
                                    {item.name}
                                </Text>
                                {item.status === 'paused' ? (
                                    <Text
                                        style={{
                                            color: theme.attention,
                                            fontFamily: fontFor(500, locale),
                                            fontSize: 13,
                                        }}>
                                        {say('automations_status_paused_label')}
                                    </Text>
                                ) : (
                                    <MutedText>
                                        <TriggerLine automation={item} />
                                    </MutedText>
                                )}
                            </Pressable>
                        )}
                    />
                )}
            </Page>
            {opened === null || query.data == null ? null : (
                <AutomationSheet
                    key={opened.id}
                    automation={opened}
                    channels={query.data.channels}
                    canManage={query.data.canManage}
                    onClose={() => setOpenedId(null)}
                    onEdit={() => edit(opened)}
                />
            )}
        </>
    )
}

/** When it runs, in a few words. */
function TriggerLine({ automation }: { readonly automation: Automation }): string {
    const { say, locale } = useApp()
    const { triggerKind, eventKind, schedule } = automation
    if (triggerKind === 'event') {
        const event = automationEvents.find(([kind]) => kind === eventKind)
        return say(event?.[1] ?? 'automations_trigger_event_label')
    }
    if (triggerKind !== 'schedule' || schedule === null)
        return say('automations_trigger_manual_label')
    const names = weekdayLabels(locale, 'UTC')
    const days = [1, 2, 3, 4, 5, 6, 0].flatMap((day, index) =>
        schedule.daysOfWeek.includes(day) ? [names[index] ?? ''] : []
    )
    return say('automations_schedule_summary_message', {
        days: formatList(locale, days),
        time: formatTimeOnly(locale, Date.UTC(2026, 0, 5, schedule.hour, schedule.minute), 'UTC'),
        timeZone: schedule.timeZone,
    })
}

function AutomationSheet({
    automation,
    channels,
    canManage,
    onClose,
    onEdit,
}: {
    readonly automation: Automation
    readonly channels: readonly Channel[]
    readonly canManage: boolean
    readonly onClose: () => void
    readonly onEdit: () => void
}) {
    const { say, t, theme, locale, client, connection, projectId, projectTimeZone, expireSession } =
        useApp()
    const [page, setPage] = useState<'main' | 'runs' | 'delete'>('main')
    const [busy, setBusy] = useState<'run' | 'change' | null>(null)
    const [error, setError] = useState<string | null>(null)
    const paused = automation.status === 'paused'
    const runs = useCachedQuery(
        page !== 'runs' || projectId === null
            ? null
            : queryKeys.automationRuns(projectId, automation.id),
        async () =>
            client === null || projectId === null ? [] : listRuns(client, projectId, automation.id)
    )

    async function change(kind: 'run' | 'change', work: () => Promise<void>) {
        if (projectId === null || busy !== null) return
        setBusy(kind)
        setError(null)
        try {
            await work()
        } catch (caught) {
            const refusal = kind === 'run' ? runRefusal(caught) : null
            if (isAuthenticationError(caught)) void expireSession()
            // It goes on without the phone: its result waits in the history.
            else if (kind === 'run' && isTimeoutError(caught)) setPage('runs')
            else setError(refusal === null ? t('pub_action_failed') : say(refusal))
        } finally {
            setBusy(null)
            queryCache.invalidate(queryKeys.automations(projectId))
        }
    }

    const run = () =>
        change('run', async () => {
            if (connection === null || projectId === null) return
            const done = await runAutomation(connection, projectId, automation.id)
            if (done.status === 'completed') showToast(say('automations_run_done_message'))
            else if (done.status === 'budget_exceeded')
                setError(say('automations_run_budget_message'))
            else if (done.status === 'paused') setError(say('automations_run_paused_message'))
            else if (done.status === 'failed') setError(say('automations_run_failed_message'))
        })

    const fact = (label: string, value: string) => (
        <View style={{ gap: 2 }}>
            <MutedText>{label}</MutedText>
            <Text
                style={{
                    color: theme.ink,
                    fontFamily: fontFor(400, locale),
                    fontSize: 15,
                    lineHeight: 21,
                    ...contentTextStyle(value),
                }}>
                {value}
            </Text>
        </View>
    )
    const granted = automationActions
        .filter(([action]) => automation.allowedActions.includes(action))
        .map(([, label]) => say(label))
    const names = (automation.channelIds ?? []).map(
        id => channels.find(channel => channel.id === id)?.name ?? ''
    )

    return (
        <BottomSheet
            visible
            onClose={onClose}
            title={page === 'runs' ? say('automations_runs_title') : automation.name}
            canDismiss={() => busy !== 'change'}
            onCloseRequest={() => {
                if (page === 'main') return false
                setPage('main')
                return true
            }}>
            {error === null ? null : <ErrorBanner message={error} />}
            {page === 'delete' ? (
                <View style={{ gap: 12 }}>
                    <ConfirmSubject
                        title={say('automations_delete_title')}
                        detail={say('automations_delete_description')}
                    />
                    <ActionButton
                        label={say('automations_delete_button')}
                        variant="destructive"
                        loading={busy !== null}
                        disabled={busy !== null}
                        onPress={() =>
                            void change('change', async () => {
                                if (client === null || projectId === null) return
                                await deleteAutomation(client, projectId, automation.id)
                                onClose()
                                showToast(say('automations_deleted_message'))
                            })
                        }
                    />
                    <ActionButton
                        label={t('common_cancel')}
                        variant="ghost"
                        disabled={busy !== null}
                        onPress={() => setPage('main')}
                    />
                </View>
            ) : page === 'runs' ? (
                runs.data === undefined ? (
                    runs.error === null ? (
                        <LoadingRow label={t('common_loading')} />
                    ) : (
                        <ErrorBanner
                            message={t('api_request_failed')}
                            onRetry={() => void runs.refresh()}
                        />
                    )
                ) : runs.data.length === 0 ? (
                    <MutedText>{say('automations_runs_empty')}</MutedText>
                ) : (
                    <View style={{ gap: 20 }}>
                        {runs.data.map(item => (
                            <View key={item.id} style={{ gap: 4 }}>
                                <Text
                                    style={{
                                        color: item.status === 'failed' ? theme.danger : theme.ink,
                                        fontFamily: fontFor(600, locale),
                                        fontSize: 14,
                                    }}>
                                    {say(runWords[item.status])}
                                </Text>
                                <MutedText>
                                    {formatDateTime(locale, item.startedAt, projectTimeZone)}
                                </MutedText>
                                {[item.summary, item.errorMessage, ...item.actionsTaken].map(
                                    (text, index) =>
                                        text === null || text === '' ? null : (
                                            <Text
                                                key={index}
                                                selectable
                                                style={{
                                                    color: theme.ink,
                                                    fontFamily: fontFor(400, locale),
                                                    fontSize: 14,
                                                    lineHeight: 20,
                                                    ...contentTextStyle(text),
                                                }}>
                                                {text}
                                            </Text>
                                        )
                                )}
                            </View>
                        ))}
                    </View>
                )
            ) : (
                <View style={{ gap: 14 }}>
                    <Text
                        selectable
                        style={{
                            color: theme.ink,
                            fontFamily: fontFor(400, locale),
                            fontSize: 15,
                            lineHeight: 22,
                            ...contentTextStyle(automation.instructions),
                        }}>
                        {automation.instructions}
                    </Text>
                    {paused ? (
                        <Text
                            style={{
                                color: theme.attention,
                                fontFamily: fontFor(500, locale),
                                fontSize: 14,
                                lineHeight: 20,
                            }}>
                            {automation.pausedReason === null ||
                            automation.pausedReason === PAUSED_BY_HAND
                                ? say('automations_status_paused_label')
                                : say('automations_paused_reason_label', {
                                      reason: automation.pausedReason,
                                  })}
                        </Text>
                    ) : null}
                    <View style={{ gap: 2 }}>
                        <MutedText>{say('automations_trigger_label')}</MutedText>
                        <Text
                            style={{
                                color: theme.ink,
                                fontFamily: fontFor(400, locale),
                                fontSize: 15,
                            }}>
                            <TriggerLine automation={automation} />
                        </Text>
                    </View>
                    {fact(
                        say('automations_permissions_label'),
                        granted.length === 0
                            ? say('automations_actions_none_label')
                            : formatList(locale, granted)
                    )}
                    {fact(
                        say('automations_channels_label'),
                        automation.channelIds === null
                            ? say('automations_channels_all_label')
                            : formatList(locale, names)
                    )}
                    {automation.nextRunAt === null || paused
                        ? null
                        : fact(
                              say('automations_next_run_label'),
                              formatDateTime(locale, automation.nextRunAt, projectTimeZone)
                          )}
                    {canManage && !paused ? (
                        <ActionButton
                            label={say('automations_run_button')}
                            loading={busy === 'run'}
                            disabled={busy !== null}
                            onPress={() => void run()}
                        />
                    ) : null}
                    <View>
                        <SettingsRow
                            icon={<SolarIcon name="clock" color={theme.muted} size={22} />}
                            label={say('automations_runs_button')}
                            onPress={() => {
                                setError(null)
                                setPage('runs')
                            }}
                        />
                        {canManage ? (
                            <>
                                <SettingsRow
                                    icon={<SolarIcon name="pen" color={theme.muted} size={22} />}
                                    label={say('automations_edit_title')}
                                    onPress={onEdit}
                                />
                                <SettingsRow
                                    icon={
                                        <SolarIcon name="restart" color={theme.muted} size={22} />
                                    }
                                    label={
                                        paused
                                            ? say('automations_resume_button')
                                            : say('automations_pause_button')
                                    }
                                    showChevron={false}
                                    onPress={() =>
                                        void change('change', async () => {
                                            if (client === null || projectId === null) return
                                            await setAutomationPaused(
                                                client,
                                                projectId,
                                                automation.id,
                                                !paused
                                            )
                                            showToast(
                                                paused
                                                    ? say('automations_resumed_message')
                                                    : say('automations_paused_message')
                                            )
                                        })
                                    }
                                />
                                <SettingsRow
                                    icon={<SolarIcon name="trash" color={theme.danger} size={22} />}
                                    label={say('automations_delete_button')}
                                    destructive
                                    showChevron={false}
                                    onPress={() => setPage('delete')}
                                />
                            </>
                        ) : null}
                    </View>
                </View>
            )}
        </BottomSheet>
    )
}
