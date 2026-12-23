import type { PublicationFirstComment } from '@postdot/client'
import { useCallback, useEffect, useState } from 'react'
import { ScrollView, Text, TextInput, View } from 'react-native'

import {
    cancelFirstComment,
    getFirstComment,
    isAuthenticationError,
    MobileApiError,
    saveFirstComment,
} from '../lib/api'
import { formatLocaleNumber } from '../lib/dates'
import { queryKeys } from '../lib/query-cache'
import { useApp } from '../lib/state'
import { studioKey, type StudioMessageKey } from '../lib/studio-messages'
import { countGraphemes } from '../lib/text-constraints'
import { contentTextStyle } from '../lib/text-direction'
import { fontFor, RADIUS_SM } from '../lib/theme'
import { useCachedQuery } from '../lib/use-query'
import { TextAction } from './compose/TextAction'
import { ActionButton } from './primitives/ActionButton'
import { ErrorBanner, Segmented } from './ui'

type Comment = NonNullable<PublicationFirstComment['firstComment']>

const stateWords: Record<Comment['state'], StudioMessageKey> = {
    waiting: studioKey('first_comment_state_waiting'),
    pending: studioKey('first_comment_state_pending'),
    running: studioKey('first_comment_state_running'),
    suspended: studioKey('first_comment_state_suspended'),
    sent: studioKey('first_comment_state_sent'),
    failed: studioKey('first_comment_state_failed'),
    ambiguous: studioKey('first_comment_state_ambiguous'),
    cancelled: studioKey('first_comment_state_cancelled'),
}

const DELAYS = [0, 300, 3_600, 86_400] as const

/**
 * One comment posted by itself under the publication. A channel that takes
 * none shows nothing here.
 */
export function FirstCommentPanel({
    publicationId,
    onUnsaved,
}: {
    readonly publicationId: string
    /** Something typed here would be lost with the sheet. */
    readonly onUnsaved: (unsaved: boolean) => void
}) {
    const { say, t, theme, client, projectId, locale, expireSession } = useApp()
    const load = useCallback(
        async (signal: AbortSignal) =>
            client === null || projectId === null
                ? null
                : getFirstComment(client, projectId, publicationId, signal),
        [client, projectId, publicationId]
    )
    const query = useCachedQuery(
        projectId === null ? null : queryKeys.firstComment(projectId, publicationId),
        load
    )
    // Null until something is typed or chosen here: the saved comment is shown meanwhile.
    const [draft, setDraft] = useState<{ readonly text: string; readonly delay: number } | null>(
        null
    )
    const [pending, setPending] = useState(false)
    const [failure, setFailure] = useState<StudioMessageKey | null>(null)

    const answer = query.data ?? null
    const typed = draft !== null && draft.text.trim() !== (answer?.firstComment?.text ?? '')
    useEffect(() => onUnsaved(typed), [typed, onUnsaved])
    if (answer === null) return null
    const comment = answer.firstComment
    const live = comment !== null && comment.state !== 'cancelled'
    const editable =
        answer.canConfigure &&
        (comment === null ||
            ['waiting', 'pending', 'suspended', 'cancelled'].includes(comment.state))
    if (!editable && !live) return null

    const saved = { text: live ? comment.text : '', delay: comment?.delaySeconds ?? 0 }
    const shown = draft ?? saved
    const count = countGraphemes(shown.text)
    const over = count > answer.textLimit
    const changed = draft !== null && (draft.text !== saved.text || draft.delay !== saved.delay)
    const delays = [...new Set([...DELAYS, saved.delay])].sort((a, b) => a - b)

    async function run(failed: StudioMessageKey, act: () => Promise<PublicationFirstComment>) {
        if (pending) return
        setPending(true)
        setFailure(null)
        try {
            const next = await act()
            query.mutate(() => next)
            setDraft(null)
        } catch (caught) {
            if (isAuthenticationError(caught)) void expireSession()
            else if (caught instanceof MobileApiError && caught.status === 409) {
                setFailure(studioKey('first_comment_conflict'))
                void query.refresh()
            } else setFailure(failed)
        } finally {
            setPending(false)
        }
    }

    function delayLabel(seconds: number): string {
        if (seconds === 0) return say('first_comment_delay_immediate')
        const [unit, length] =
            seconds % 86_400 === 0
                ? (['day', 86_400] as const)
                : seconds % 3_600 === 0
                  ? (['hour', 3_600] as const)
                  : (['minute', 60] as const)
        return new Intl.NumberFormat(locale, { style: 'unit', unit, unitDisplay: 'long' }).format(
            Math.round(seconds / length)
        )
    }

    const quiet = { color: theme.muted, fontFamily: fontFor(400, locale), fontSize: 13 }

    if (draft === null && !live) {
        return (
            <TextAction
                icon="chat"
                label={say('first_comment_title')}
                onPress={() => setDraft(saved)}
            />
        )
    }
    return (
        <View style={{ gap: 10 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <Text
                    accessibilityRole="header"
                    style={{
                        flex: 1,
                        color: theme.ink,
                        fontFamily: fontFor(600, locale),
                        fontSize: 15,
                    }}>
                    {say('first_comment_title')}
                </Text>
                {live ? <Text style={quiet}>{say(stateWords[comment.state])}</Text> : null}
            </View>
            {editable ? (
                <>
                    <TextInput
                        accessibilityLabel={say('first_comment_text_label')}
                        value={shown.text}
                        editable={!pending}
                        multiline
                        onChangeText={text => setDraft({ ...shown, text })}
                        placeholder={say('first_comment_text_placeholder')}
                        placeholderTextColor={theme.muted}
                        style={{
                            minHeight: 88,
                            padding: 12,
                            borderRadius: RADIUS_SM,
                            borderCurve: 'continuous',
                            backgroundColor: theme.recessed,
                            color: theme.ink,
                            fontFamily: fontFor(400, locale),
                            fontSize: 15,
                            lineHeight: 21,
                            textAlignVertical: 'top',
                            ...contentTextStyle(
                                shown.text || say('first_comment_text_placeholder')
                            ),
                        }}
                    />
                    <Text
                        style={{
                            ...quiet,
                            alignSelf: 'flex-end',
                            color: over ? theme.danger : theme.muted,
                            fontVariant: ['tabular-nums'],
                        }}>
                        {`${formatLocaleNumber(locale, count)} / ${formatLocaleNumber(locale, answer.textLimit)}`}
                    </Text>
                    <Text style={quiet}>{say('first_comment_delay_label')}</Text>
                    <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                        <Segmented
                            label={say('first_comment_delay_label')}
                            value={String(shown.delay)}
                            options={delays.map(seconds => ({
                                value: String(seconds),
                                label: delayLabel(seconds),
                            }))}
                            onChange={value => setDraft({ ...shown, delay: Number(value) })}
                        />
                    </ScrollView>
                    <Text style={quiet}>{say('first_comment_consent')}</Text>
                </>
            ) : live ? (
                <Text
                    selectable
                    style={{
                        color: theme.ink,
                        fontFamily: fontFor(400, locale),
                        fontSize: 15,
                        lineHeight: 21,
                        ...contentTextStyle(comment.text),
                    }}>
                    {comment.text}
                </Text>
            ) : null}
            {failure === null ? null : <ErrorBanner message={say(failure)} />}
            {editable && changed ? (
                <ActionButton
                    label={say('first_comment_save_enable')}
                    loading={pending}
                    disabled={pending || over || shown.text.trim() === ''}
                    onPress={() =>
                        void run(studioKey('first_comment_save_failed'), () =>
                            saveFirstComment(client!, projectId!, publicationId, {
                                text: shown.text.trim(),
                                delaySeconds: shown.delay,
                                expectedRevision: comment?.revision ?? 0,
                            })
                        )
                    }
                />
            ) : null}
            {editable && !live ? (
                <ActionButton
                    label={t('common_cancel')}
                    variant="ghost"
                    disabled={pending}
                    onPress={() => setDraft(null)}
                />
            ) : editable && live && answer.canManage ? (
                <ActionButton
                    label={say('first_comment_cancel')}
                    variant="ghost"
                    disabled={pending}
                    onPress={() =>
                        void run(studioKey('first_comment_cancel_failed'), () =>
                            cancelFirstComment(client!, projectId!, publicationId, comment.revision)
                        )
                    }
                />
            ) : null}
        </View>
    )
}
