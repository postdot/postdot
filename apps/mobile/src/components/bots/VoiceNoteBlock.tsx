import { projectGuidelineMaxLength, type BlockPlace, type VoiceNote } from '@postdot/core'
import { useRouter } from 'expo-router'
import { useState } from 'react'
import { Pressable, Text, View } from 'react-native'

import { askName } from '../../lib/ask'
import { formatDate } from '../../lib/dates'
import { answerVoiceNote, readVoiceNote } from '../../lib/post-versions'
import { queryKeys } from '../../lib/query-cache'
import { useApp } from '../../lib/state'
import { contentTextStyle } from '../../lib/text-direction'
import { fontFor, RADIUS } from '../../lib/theme'
import { SolarIcon } from '../Icon'
import { ActionButton } from '../primitives/ActionButton'
import { Quiet } from './BotPickers'
import { actionKey, actionRow } from './BotProposal'
import { useLive } from './use-live'

/** One sentence about how a project speaks: kept, corrected or refused, with its posts. */
export function VoiceNoteBlock({
    projectId,
    noteId,
    place,
}: {
    readonly projectId: string
    readonly noteId: string
    readonly place: BlockPlace
}) {
    const { say, t, theme, locale } = useApp()
    const router = useRouter()
    const live = useLive<VoiceNote>(
        queryKeys.voiceNote(projectId, noteId),
        connection => readVoiceNote(connection, projectId, noteId),
        place.moved
    )
    const [open, setOpen] = useState(false)
    const note = live.value
    // Said again with other words, it is answered further down.
    if (note === undefined || (place.again && note.state === 'waiting')) return null
    const answer = (keep: boolean, statement?: string) =>
        void live.change(connection =>
            answerVoiceNote(connection, note, {
                keep,
                ...(statement === undefined ? {} : { statement }),
            })
        )
    const link = (label: string, onPress: () => void) => (
        <Pressable
            accessibilityRole="button"
            disabled={live.pending}
            hitSlop={{ left: 8, right: 8 }}
            onPress={onPress}
            style={({ pressed }) => ({
                alignSelf: 'flex-start',
                justifyContent: 'center',
                minHeight: 44,
                paddingHorizontal: 4,
                opacity: pressed || live.pending ? 0.6 : 1,
            })}>
            <Text style={{ color: theme.accent, fontFamily: fontFor(500, locale), fontSize: 15 }}>
                {label}
            </Text>
        </Pressable>
    )
    const failure =
        live.failed === null ? null : (
            <Text
                accessibilityRole="alert"
                style={{ color: theme.danger, fontFamily: fontFor(400, locale), fontSize: 14 }}>
                {live.failed === 'guidelines_full'
                    ? say('guideline_full')
                    : say('dot_save_failed_label')}
            </Text>
        )
    if (note.kind === 'language')
        return (
            <View>
                <Quiet>
                    {note.state === 'kept'
                        ? say('voice_language_message', { statement: note.statement })
                        : say('voice_language_once_message')}
                </Quiet>
                {note.state === 'kept' && note.canDecide
                    ? link(say('voice_language_once_button'), () => answer(false))
                    : null}
                {failure}
            </View>
        )
    const waits = note.state === 'waiting'
    return (
        <View style={{ gap: 10 }}>
            <View
                style={{
                    gap: 6,
                    padding: 14,
                    borderRadius: RADIUS,
                    borderCurve: 'continuous',
                    backgroundColor: theme.surface,
                }}>
                {waits ? (
                    <Quiet>{say('voice_keep_title', { project: note.projectName })}</Quiet>
                ) : null}
                <Text
                    selectable
                    style={{
                        color: note.state === 'refused' ? theme.muted : theme.ink,
                        fontFamily: fontFor(waits ? 500 : 400, locale),
                        fontSize: 17,
                        lineHeight: 25,
                        ...contentTextStyle(note.statement),
                    }}>
                    {note.statement}
                </Text>
                {note.state === 'kept' ? (
                    <Quiet>{say('voice_kept_message', { project: note.projectName })}</Quiet>
                ) : note.state === 'refused' ? (
                    <Quiet>{say('voice_refused_message')}</Quiet>
                ) : null}
            </View>
            {note.state === 'kept'
                ? link(say('common_view'), () =>
                      router.push({ pathname: '/project-bots', params: { projectId } })
                  )
                : null}
            {!waits ? null : note.canDecide ? (
                <View style={actionRow}>
                    <ActionButton
                        label={say('voice_keep_button')}
                        disabled={live.pending}
                        style={actionKey}
                        onPress={() => answer(true)}
                    />
                    <ActionButton
                        variant="secondary"
                        label={say('voice_correct_button')}
                        disabled={live.pending}
                        style={actionKey}
                        onPress={() =>
                            askName(
                                {
                                    title: say('voice_keep_title', { project: note.projectName }),
                                    value: note.statement,
                                    maxLength: projectGuidelineMaxLength,
                                    yes: say('voice_keep_button'),
                                    no: t('common_cancel'),
                                },
                                statement => answer(true, statement)
                            )
                        }
                    />
                    <ActionButton
                        variant="secondary"
                        label={say('voice_refuse_button')}
                        disabled={live.pending}
                        style={actionKey}
                        onPress={() => answer(false)}
                    />
                </View>
            ) : (
                <Quiet>{say('voice_ask_editor_message')}</Quiet>
            )}
            {failure}
            {waits ? <Quiet>{say('voice_scope_note')}</Quiet> : null}
            {waits && note.origins.length > 0 ? (
                <>
                    <Pressable
                        accessibilityRole="button"
                        accessibilityState={{ expanded: open }}
                        onPress={() => setOpen(!open)}
                        style={{
                            flexDirection: 'row',
                            alignItems: 'center',
                            alignSelf: 'flex-start',
                            gap: 6,
                            minHeight: 44,
                            paddingHorizontal: 4,
                        }}>
                        <Text
                            style={{
                                color: theme.ink,
                                fontFamily: fontFor(400, locale),
                                fontSize: 14,
                            }}>
                            {say('voice_posts_label', { count: note.origins.length })}
                        </Text>
                        <View style={{ transform: [{ rotate: open ? '180deg' : '0deg' }] }}>
                            <SolarIcon name="chevronDown" color={theme.muted} size={16} />
                        </View>
                    </Pressable>
                    {open ? (
                        <View
                            style={{
                                gap: 14,
                                padding: 14,
                                borderRadius: RADIUS,
                                borderCurve: 'continuous',
                                backgroundColor: theme.surface,
                            }}>
                            {note.origins.map(origin => (
                                <View key={origin.at} style={{ flexDirection: 'row', gap: 12 }}>
                                    <View style={{ flex: 1 }}>
                                        <Text
                                            style={{
                                                color: theme.ink,
                                                fontFamily: fontFor(500, locale),
                                                fontSize: 15,
                                                lineHeight: 21,
                                                ...contentTextStyle(origin.title),
                                            }}>
                                            {origin.title}
                                        </Text>
                                        <Quiet>{origin.way}</Quiet>
                                    </View>
                                    <Quiet>{formatDate(locale, origin.at)}</Quiet>
                                </View>
                            ))}
                        </View>
                    ) : null}
                </>
            ) : null}
        </View>
    )
}
