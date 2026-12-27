import { nextRecurrenceInstants } from '@postdot/core'
import { useEffect, useState } from 'react'
import { Text, TextInput, View } from 'react-native'

import { isAuthenticationError, setPublicationRecurrence } from '../lib/api'
import {
    recurrenceDraftFor,
    recurrenceIsDirty,
    parseRecurrenceDraft,
    recurrenceRepeatDisabled,
    recurrenceWeekdayName,
    type PublicationRecurrence,
    type RecurrenceDraft,
} from '../lib/recurrence'
import { useApp } from '../lib/state'
import { contentTextStyle } from '../lib/text-direction'
import { fontFor, RADIUS } from '../lib/theme'
import { fillTrashTemplate } from '../lib/trash'
import { ActionButton } from './primitives/ActionButton'
import { Toggle } from './primitives/Toggle'
import { ErrorBanner } from './ui'

const editableStates = ['draft', 'scheduled', 'ready', 'failed']

interface RecurrencePublication {
    readonly id: string
    readonly state: string
    readonly scheduledAt?: number | null
    readonly recurrence?: PublicationRecurrence | null
}

/**
 * Evergreen repetition for one publication, quiet until switched on: the
 * toggle names the capability, the interval and run-cap fields appear only
 * while it is on, and saving writes through the recurrence endpoint. Mirrors
 * the Studio panel's shape and validation bounds.
 */
export function RecurrencePanel({
    publication,
    onSaved,
}: {
    readonly publication: RecurrencePublication
    readonly onSaved: () => void
}) {
    const { say, t, theme, client, projectId, locale, projectTimeZone, expireSession } = useApp()
    const recurrence = publication.recurrence ?? null
    const editable = editableStates.includes(publication.state)
    // Saved state, not the draft: the repeat switch stays locked until a
    // resume is saved, while the pause switch below remains free to use.
    const repeatDisabled = recurrenceRepeatDisabled(publication.state, recurrence)
    const [draft, setDraft] = useState<RecurrenceDraft>(() => recurrenceDraftFor(recurrence))
    const [pending, setPending] = useState(false)
    const [failed, setFailed] = useState(false)

    const storedKey = JSON.stringify(recurrence)
    useEffect(() => {
        setDraft(recurrenceDraftFor(recurrence))
        setFailed(false)
        // The stored recurrence changing (a reload after save) reseeds the fields.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [storedKey])

    if (!editable && recurrence === null) return null

    const storedWeekday = recurrence?.cadence.kind === 'weekday'
    const parsed = parseRecurrenceDraft(draft, storedWeekday ? 'weekday' : 'interval')
    const dirty = recurrenceIsDirty(recurrence, draft)
    const intervalInvalid = parsed.ok === false && parsed.error === 'interval'
    const maxRunsInvalid = parsed.ok === false && parsed.error === 'maxRuns'

    async function save() {
        if (client === null || projectId === null || pending || !parsed.ok || !dirty) return
        setPending(true)
        setFailed(false)
        try {
            await setPublicationRecurrence(client, projectId, publication.id, {
                enabled: draft.enabled,
                ...(storedWeekday && recurrence?.cadence.kind === 'weekday'
                    ? {
                          cadenceKind: 'weekday' as const,
                          weekday: recurrence.cadence.weekday,
                          time: recurrence.cadence.time,
                      }
                    : {}),
                intervalDays: parsed.intervalDays,
                maxRuns: parsed.maxRuns,
                paused: parsed.paused,
            })
            onSaved()
        } catch (caught) {
            if (isAuthenticationError(caught)) void expireSession()
            else setFailed(true)
        } finally {
            setPending(false)
        }
    }

    const inputStyle = {
        flex: 1,
        minHeight: 44,
        paddingHorizontal: 10,
        color: theme.ink,
        fontFamily: fontFor(400, locale),
        fontSize: 15,
        backgroundColor: theme.recessed,
        borderRadius: RADIUS,
    }

    return (
        <View style={{ gap: 10, paddingVertical: 4 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 44 }}>
                <Toggle
                    accessibilityLabel={t('publication_recurrence_title')}
                    accessibilityHint={
                        repeatDisabled
                            ? t('publication_recurrence_paused_scheduled_note')
                            : undefined
                    }
                    value={draft.enabled}
                    disabled={!editable || pending || repeatDisabled}
                    onValueChange={value => setDraft(current => ({ ...current, enabled: value }))}
                />
                <Text
                    style={{
                        flex: 1,
                        color: theme.ink,
                        fontFamily: fontFor(500, locale),
                        fontSize: 15,
                        ...contentTextStyle(t('publication_recurrence_title')),
                    }}>
                    {t('publication_recurrence_title')}
                </Text>
            </View>

            {repeatDisabled && editable ? (
                <Text
                    style={{
                        color: theme.muted,
                        fontFamily: fontFor(400, locale),
                        fontSize: 13,
                        ...contentTextStyle(t('publication_recurrence_paused_scheduled_note')),
                    }}>
                    {t('publication_recurrence_paused_scheduled_note')}
                </Text>
            ) : null}

            {recurrence?.active ? (
                <Text
                    style={{
                        color: theme.muted,
                        fontFamily: fontFor(400, locale),
                        fontSize: 13,
                    }}>
                    {recurrence.cadence.kind === 'weekday'
                        ? recurrence.maxRuns === null
                            ? fillTrashTemplate(t('publication_recurrence_weekday_summary'), {
                                  weekday: recurrenceWeekdayName(
                                      recurrence.cadence.weekday,
                                      locale
                                  ),
                                  time: recurrence.cadence.time,
                              })
                            : fillTrashTemplate(t('publication_recurrence_weekday_max_summary'), {
                                  weekday: recurrenceWeekdayName(
                                      recurrence.cadence.weekday,
                                      locale
                                  ),
                                  time: recurrence.cadence.time,
                                  maxRuns: String(recurrence.maxRuns),
                              })
                        : recurrence.cadence.intervalDays === 1
                          ? recurrence.maxRuns === null
                              ? say('publication_recurrence_daily_message')
                              : say('publication_recurrence_daily_max_message', {
                                    maxRuns: recurrence.maxRuns,
                                })
                          : recurrence.maxRuns === null
                            ? fillTrashTemplate(t('publication_recurrence_summary'), {
                                  days: String(recurrence.cadence.intervalDays),
                              })
                            : fillTrashTemplate(t('publication_recurrence_summary_max'), {
                                  days: String(recurrence.cadence.intervalDays),
                                  maxRuns: String(recurrence.maxRuns),
                              })}
                </Text>
            ) : null}

            {recurrence?.active && recurrence.paused ? (
                <Text
                    style={{
                        color: theme.muted,
                        fontFamily: fontFor(400, locale),
                        fontSize: 13,
                        ...contentTextStyle(t('publication_recurrence_paused_label')),
                    }}>
                    {t('publication_recurrence_paused_label')}
                </Text>
            ) : null}

            {recurrence?.active && !recurrence.paused && publication.scheduledAt ? (
                <Text
                    style={{
                        color: theme.muted,
                        fontFamily: fontFor(400, locale),
                        fontSize: 13,
                    }}>
                    {`${t('publication_recurrence_next_label')} ${nextRecurrenceInstants({
                        cadence: recurrence.cadence,
                        maxRuns: recurrence.maxRuns,
                        endsAt: recurrence.endsAt,
                        runCount: recurrence.runCount,
                        timeZone: projectTimeZone,
                        anchorAt: publication.scheduledAt,
                        afterAt: publication.scheduledAt,
                        count: 3,
                    })
                        .map(instant =>
                            new Intl.DateTimeFormat(locale, {
                                weekday: 'short',
                                month: 'short',
                                day: 'numeric',
                                hour: 'numeric',
                                minute: '2-digit',
                                timeZone: projectTimeZone,
                            }).format(instant)
                        )
                        .join(', ')}`}
                </Text>
            ) : null}

            {draft.enabled ? (
                <>
                    {!storedWeekday ? (
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                            <Text
                                style={{
                                    color: theme.muted,
                                    fontFamily: fontFor(400, locale),
                                    fontSize: 13,
                                }}>
                                {t('publication_recurrence_every_label')}
                            </Text>
                            <TextInput
                                accessibilityLabel={t('publication_recurrence_every_label')}
                                value={draft.intervalDays}
                                onChangeText={value =>
                                    setDraft(current => ({ ...current, intervalDays: value }))
                                }
                                keyboardType="number-pad"
                                editable={editable && !pending}
                                style={inputStyle}
                            />
                            <Text
                                style={{
                                    color: theme.muted,
                                    fontFamily: fontFor(400, locale),
                                    fontSize: 13,
                                }}>
                                {t('publication_recurrence_days')}
                            </Text>
                        </View>
                    ) : null}
                    {intervalInvalid ? (
                        <Text
                            style={{
                                color: theme.danger,
                                fontFamily: fontFor(400, locale),
                                fontSize: 13,
                                ...contentTextStyle(t('publication_recurrence_invalid')),
                            }}>
                            {t('publication_recurrence_invalid')}
                        </Text>
                    ) : null}
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                        <Text
                            style={{
                                color: theme.muted,
                                fontFamily: fontFor(400, locale),
                                fontSize: 13,
                            }}>
                            {t('publication_recurrence_max_runs_label')}
                        </Text>
                        <TextInput
                            accessibilityLabel={t('publication_recurrence_max_runs_label')}
                            value={draft.maxRuns}
                            onChangeText={value =>
                                setDraft(current => ({ ...current, maxRuns: value }))
                            }
                            keyboardType="number-pad"
                            editable={editable && !pending}
                            style={inputStyle}
                        />
                    </View>
                    <Text
                        style={{
                            color: theme.muted,
                            fontFamily: fontFor(400, locale),
                            fontSize: 12,
                            ...contentTextStyle(t('publication_recurrence_max_runs_hint')),
                        }}>
                        {t('publication_recurrence_max_runs_hint')}
                    </Text>
                    {maxRunsInvalid ? (
                        <Text
                            style={{
                                color: theme.danger,
                                fontFamily: fontFor(400, locale),
                                fontSize: 13,
                                ...contentTextStyle(t('publication_recurrence_invalid_max')),
                            }}>
                            {t('publication_recurrence_invalid_max')}
                        </Text>
                    ) : null}
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                        <Text
                            style={{
                                color: theme.muted,
                                fontFamily: fontFor(400, locale),
                                fontSize: 13,
                            }}>
                            {t('publication_recurrence_paused_label')}
                        </Text>
                        <Toggle
                            accessibilityLabel={t('publication_recurrence_paused_label')}
                            value={draft.paused}
                            disabled={!editable || pending}
                            onValueChange={value =>
                                setDraft(current => ({ ...current, paused: value }))
                            }
                        />
                    </View>
                    <Text
                        style={{
                            color: theme.muted,
                            fontFamily: fontFor(400, locale),
                            fontSize: 13,
                            ...contentTextStyle(t('publication_recurrence_note')),
                        }}>
                        {t('publication_recurrence_note')}
                    </Text>
                </>
            ) : null}

            {failed ? <ErrorBanner message={t('pub_action_failed')} /> : null}

            {editable && dirty ? (
                <ActionButton
                    label={t('publication_recurrence_save')}
                    numberOfLines={1}
                    disabled={pending || !parsed.ok}
                    onPress={() => void save()}
                />
            ) : null}
        </View>
    )
}
