import { useState } from 'react'
import { Pressable, Text, View } from 'react-native'

import {
    bulkEditPublications,
    cancelPublications,
    isAuthenticationError,
    isCadenceConflict,
    listProjectTags,
    reschedulePublications,
    restorePublications,
    type CadenceConflictError,
} from '../../lib/api'
import { civilFromTimestamp, timestampFromCivil, type CivilDateTime } from '../../lib/dates'
import {
    formerTimes,
    opposite,
    refusalWord,
    SHIFTS,
    shiftedTime,
    shiftLabel,
    tagUse,
    type PlanSelection,
    type Shift,
} from '../../lib/plan-selection'
import { invalidateProjectQueries, queryKeys } from '../../lib/query-cache'
import type { QueuePublication } from '../../lib/queue'
import { useApp } from '../../lib/state'
import { contentTextStyle } from '../../lib/text-direction'
import { fontFor, RADIUS_SM } from '../../lib/theme'
import { useCachedQuery } from '../../lib/use-query'
import { SolarIcon, type IconName } from '../Icon'
import { ActionButton } from '../primitives/ActionButton'
import { BottomSheet } from '../primitives/BottomSheet'
import { showToast } from '../Toast'
import { CadenceConfirm, ConfirmSubject, DateTimePickerFields, ErrorBanner, MutedText } from '../ui'
import { CheckMark } from './CheckMark'

type Panel = 'time' | 'tags' | 'cancel' | 'refused'

interface Refused {
    readonly title: string
    readonly code: string
}

const HOUR = 3_600_000

/** The next full hour, or where the first chosen post already is. */
function firstTime(waiting: readonly QueuePublication[]): number {
    const next = Math.ceil((Date.now() + HOUR) / HOUR) * HOUR
    return waiting.reduce(
        (first, { scheduledAt }) =>
            scheduledAt !== null && scheduledAt > Date.now() && scheduledAt < first
                ? scheduledAt
                : first,
        waiting.some(({ scheduledAt }) => (scheduledAt ?? 0) > Date.now()) ? Infinity : next
    )
}

/** What can be done with the posts chosen in the list, all at once. */
export function PlanActions({
    items,
    selection,
    allChosen,
    onChooseAll,
    onDone,
}: {
    readonly items: readonly QueuePublication[]
    readonly selection: PlanSelection
    readonly allChosen: boolean
    readonly onChooseAll: () => void
    readonly onDone: () => void
}) {
    const { say, t, theme, locale, client, projectId, projectTimeZone, expireSession } = useApp()
    const [panel, setPanel] = useState<Panel | null>(null)
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const [civil, setCivil] = useState<CivilDateTime>(() =>
        civilFromTimestamp(Date.now(), projectTimeZone)
    )
    const [refused, setRefused] = useState<readonly Refused[]>([])
    const [cadence, setCadence] = useState<{
        readonly conflict: CadenceConflictError
        readonly at: number
    } | null>(null)
    const tags = useCachedQuery(
        projectId === null ? null : queryKeys.projectTags(projectId),
        async signal => (client === null ? [] : listProjectTags(client, projectId!, signal))
    )
    const { postIds, waiting } = selection

    /** Runs one change; a failure is said where it was asked. */
    async function change(work: () => Promise<void>) {
        if (busy) return
        setBusy(true)
        setError(null)
        try {
            await work()
        } catch (caught) {
            if (isAuthenticationError(caught)) void expireSession()
            else setError(t('pub_action_failed'))
        } finally {
            setBusy(false)
        }
    }

    async function edit(input: {
        readonly shift?: Shift
        readonly addTagIds?: readonly string[]
        readonly removeTagIds?: readonly string[]
    }) {
        if (client === null || projectId === null) return
        const result = await bulkEditPublications(client, projectId, { postIds, ...input })
        invalidateProjectQueries(projectId)
        const applied = result.appliedPostIds
        const { shift } = input
        if (applied.length > 0) {
            const former = formerTimes(
                waiting.filter(({ postId }) => applied.includes(postId)),
                Date.now()
            )
            showToast(
                say('queue_bulk_edit_applied_message', { count: applied.length }),
                shift === undefined || former === null
                    ? undefined
                    : {
                          label: say('common_undo'),
                          run: () =>
                              void bulkEditPublications(client, projectId, {
                                  postIds: applied,
                                  shift: opposite(shift),
                              })
                                  .then(() => invalidateProjectQueries(projectId))
                                  .catch(() => showToast(t('pub_action_failed'))),
                      }
            )
        }
        if (result.refused.length === 0) {
            setPanel(null)
            if (shift !== undefined) onDone()
            return
        }
        setRefused(
            result.refused.map(({ postId, code }) => {
                const lead = items.find(item => item.postId === postId)
                return {
                    title: lead?.postTitle || lead?.sourceExcerpt || t('search_untitled_post'),
                    code,
                }
            })
        )
        setPanel('refused')
    }

    async function moveTo(at: number, confirmation?: string) {
        if (client === null || projectId === null) return
        const former = formerTimes(waiting, Date.now())
        const ids = waiting.map(({ id }) => id)
        try {
            await reschedulePublications(client, projectId, ids, at, {
                cadenceConfirmation: confirmation,
            })
        } catch (caught) {
            if (!isCadenceConflict(caught)) throw caught
            setCadence({ conflict: caught, at })
            return
        }
        invalidateProjectQueries(projectId)
        setCadence(null)
        setPanel(null)
        onDone()
        showToast(
            say('queue_bulk_edit_applied_message', { count: postIds.length }),
            former === null
                ? undefined
                : {
                      label: say('common_undo'),
                      run: () =>
                          void reschedulePublications(client, projectId, ids, at, {
                              scheduledTimes: former,
                          })
                              .then(() => invalidateProjectQueries(projectId))
                              .catch(() => showToast(t('pub_action_failed'))),
                  }
        )
    }

    function open(next: Panel) {
        setError(null)
        setCadence(null)
        if (next === 'time') setCivil(civilFromTimestamp(firstTime(waiting), projectTimeZone))
        setPanel(next)
    }

    const action = (icon: IconName, label: string, disabled: boolean, run: () => void) => (
        <Pressable
            accessibilityRole="button"
            accessibilityLabel={label}
            accessibilityState={{ disabled }}
            disabled={disabled}
            onPress={run}
            style={({ pressed }) => ({
                width: 48,
                height: 48,
                alignItems: 'center',
                justifyContent: 'center',
                borderRadius: RADIUS_SM,
                backgroundColor: pressed ? theme.recessed : 'transparent',
                opacity: disabled ? 0.35 : 1,
            })}>
            <SolarIcon name={icon} color={theme.ink} size={22} />
        </Pressable>
    )
    const none = postIds.length === 0
    const chooseLabel = allChosen ? say('queue_clear_selection') : say('queue_select_all_visible')
    const shifts = SHIFTS.map(shift => ({ shift, label: shiftLabel(shift, locale) })).filter(
        ({ shift, label }) =>
            label !== null &&
            waiting.every(({ scheduledAt }) => shiftedTime(scheduledAt ?? 0, shift) > Date.now())
    )
    const live = (tags.data ?? []).filter(({ archivedAt }) => archivedAt === null)

    return (
        <>
            <View
                accessibilityRole="toolbar"
                accessibilityLabel={say('queue_bulk_actions')}
                style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    paddingHorizontal: 8,
                    paddingVertical: 6,
                    borderTopWidth: 1,
                    borderTopColor: theme.border,
                    backgroundColor: theme.surface,
                }}>
                {action('close', t('common_close'), false, onDone)}
                <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={chooseLabel}
                    onPress={onChooseAll}
                    style={({ pressed }) => ({
                        flex: 1,
                        minHeight: 48,
                        justifyContent: 'center',
                        paddingHorizontal: 6,
                        opacity: pressed ? 0.6 : 1,
                    })}>
                    <Text
                        accessibilityLiveRegion="polite"
                        numberOfLines={1}
                        style={{
                            color: theme.ink,
                            fontFamily: fontFor(600, locale),
                            fontSize: 14,
                        }}>
                        {say('queue_selected_items', { count: postIds.length })}
                    </Text>
                    <Text
                        numberOfLines={1}
                        style={{
                            color: theme.accent,
                            fontFamily: fontFor(500, locale),
                            fontSize: 12,
                        }}>
                        {chooseLabel}
                    </Text>
                </Pressable>
                {action('calendar', say('queue_reschedule'), waiting.length === 0, () =>
                    open('time')
                )}
                {action('tag', say('queue_bulk_edit_tags_label'), none, () => open('tags'))}
                {action('trash', say('queue_cancel'), waiting.length === 0, () => open('cancel'))}
            </View>

            <BottomSheet
                visible={panel === 'time'}
                onClose={() => setPanel(null)}
                canDismiss={() => !busy}
                title={say('queue_reschedule_title', { count: postIds.length })}>
                {waiting.length === postIds.length ? null : (
                    <MutedText>
                        {say('queue_reschedule_together_message', { count: waiting.length })}
                    </MutedText>
                )}
                {error === null ? null : <ErrorBanner message={error} />}
                {shifts.length === 0 ? null : (
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                        {shifts.map(({ shift, label }) => (
                            <Pressable
                                key={`${shift.amount}${shift.unit}`}
                                accessibilityRole="button"
                                disabled={busy}
                                onPress={() => void change(() => edit({ shift }))}
                                style={({ pressed }) => ({
                                    minHeight: 44,
                                    justifyContent: 'center',
                                    paddingHorizontal: 14,
                                    borderRadius: RADIUS_SM,
                                    backgroundColor: theme.recessed,
                                    opacity: busy ? 0.45 : pressed ? 0.7 : 1,
                                })}>
                                <Text
                                    style={{
                                        color: theme.ink,
                                        fontFamily: fontFor(500, locale),
                                        fontSize: 14,
                                    }}>
                                    {label}
                                </Text>
                            </Pressable>
                        ))}
                    </View>
                )}
                <DateTimePickerFields civil={civil} onChange={setCivil} disabled={busy} />
                {cadence === null ? (
                    <ActionButton
                        label={say('queue_reschedule_submit')}
                        loading={busy}
                        disabled={busy}
                        onPress={() => {
                            const at = timestampFromCivil(civil, projectTimeZone)
                            if (typeof at !== 'number') setError(t('schedule_error_invalid'))
                            else if (at <= Date.now()) setError(t('schedule_error_past'))
                            else void change(() => moveTo(at))
                        }}
                    />
                ) : (
                    <CadenceConfirm
                        warnings={cadence.conflict.warnings}
                        busy={busy}
                        onConfirm={() =>
                            void change(() => moveTo(cadence.at, cadence.conflict.confirmation))
                        }
                        onCancel={() => setCadence(null)}
                    />
                )}
            </BottomSheet>

            <BottomSheet
                visible={panel === 'tags'}
                onClose={() => setPanel(null)}
                title={say('queue_bulk_edit_tags_label')}>
                {error === null ? null : <ErrorBanner message={error} />}
                {live.length === 0 ? <MutedText>{t('compose_tags_empty')}</MutedText> : null}
                <View>
                    {live.map(tag => {
                        const use = tagUse(items, postIds, tag.id)
                        return (
                            <Pressable
                                key={tag.id}
                                accessibilityRole="checkbox"
                                accessibilityLabel={tag.name}
                                accessibilityState={{
                                    checked: use === 'some' ? 'mixed' : use === 'all',
                                    disabled: busy,
                                }}
                                disabled={busy}
                                onPress={() =>
                                    void change(() =>
                                        edit(
                                            use === 'all'
                                                ? { removeTagIds: [tag.id] }
                                                : { addTagIds: [tag.id] }
                                        )
                                    )
                                }
                                style={({ pressed }) => ({
                                    flexDirection: 'row',
                                    alignItems: 'center',
                                    gap: 12,
                                    minHeight: 48,
                                    opacity: busy ? 0.5 : pressed ? 0.7 : 1,
                                })}>
                                <CheckMark state={use} />
                                <Text
                                    style={{
                                        flex: 1,
                                        color: theme.ink,
                                        fontFamily: fontFor(500, locale),
                                        fontSize: 15,
                                        ...contentTextStyle(tag.name),
                                    }}>
                                    {tag.name}
                                </Text>
                            </Pressable>
                        )
                    })}
                </View>
            </BottomSheet>

            <BottomSheet
                visible={panel === 'cancel'}
                onClose={() => setPanel(null)}
                canDismiss={() => !busy}>
                <ConfirmSubject
                    title={say('queue_cancel_title', { count: waiting.length })}
                    detail={say('queue_cancel_description')}
                />
                {error === null ? null : <ErrorBanner message={error} />}
                <View style={{ gap: 10 }}>
                    <ActionButton
                        label={say('queue_cancel_submit')}
                        variant="destructive"
                        loading={busy}
                        disabled={busy}
                        onPress={() =>
                            void change(async () => {
                                if (client === null || projectId === null) return
                                const ids = waiting.map(({ id }) => id)
                                await cancelPublications(client, projectId, ids)
                                invalidateProjectQueries(projectId)
                                setPanel(null)
                                onDone()
                                showToast(say('queue_cancelled'), {
                                    label: say('publication_restore'),
                                    run: () =>
                                        void restorePublications(client, projectId, ids)
                                            .then(() => {
                                                invalidateProjectQueries(projectId)
                                                showToast(say('publication_restored'))
                                            })
                                            .catch(() => showToast(t('pub_action_failed'))),
                                })
                            })
                        }
                    />
                    <ActionButton
                        label={t('common_keep_editing')}
                        variant="ghost"
                        disabled={busy}
                        onPress={() => setPanel(null)}
                    />
                </View>
            </BottomSheet>

            <BottomSheet
                visible={panel === 'refused'}
                onClose={() => setPanel(null)}
                title={say('queue_bulk_edit_cannot_title')}>
                <View style={{ gap: 14 }}>
                    {refused.map(({ title, code }, index) => (
                        <View key={index} style={{ gap: 2 }}>
                            <Text
                                numberOfLines={2}
                                style={{
                                    color: theme.ink,
                                    fontFamily: fontFor(500, locale),
                                    fontSize: 15,
                                    ...contentTextStyle(title),
                                }}>
                                {title}
                            </Text>
                            <MutedText>{say(refusalWord(code))}</MutedText>
                        </View>
                    ))}
                </View>
            </BottomSheet>
        </>
    )
}
