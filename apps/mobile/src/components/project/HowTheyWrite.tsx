import {
    projectGuidelineMaxLength,
    projectGuidelineTopics,
    type ProjectGuidelineTopic,
    type ProjectMethod,
} from '@postdot/core'
import { useRouter } from 'expo-router'
import { useState } from 'react'
import { Keyboard, Pressable, View } from 'react-native'

import { isAuthenticationError, listChannels, MobileApiError } from '../../lib/api'
import { formatDate, formatLocaleNumber } from '../../lib/dates'
import type { MobileLocale } from '../../lib/i18n'
import { formatList } from '../../lib/list-format'
import { methodOrigin, readMethods, removeMethod } from '../../lib/methods'
import {
    deleteGuideline,
    readGuidelines,
    saveGuideline,
    type Guideline,
} from '../../lib/project-settings'
import { queryCache, queryKeys } from '../../lib/query-cache'
import { useApp } from '../../lib/state'
import { studioKey, type Say, type StudioMessageKey } from '../../lib/studio-messages'
import { useCachedQuery } from '../../lib/use-query'
import { ChoiceRow } from '../ChoiceRow'
import { SolarIcon } from '../Icon'
import { Words } from '../methods/MethodParts'
import { ActionButton } from '../primitives/ActionButton'
import { BottomSheet } from '../primitives/BottomSheet'
import { GroupedSection } from '../primitives/GroupedSection'
import { Menu } from '../primitives/Menu'
import { SettingsRow } from '../primitives/SettingsRow'
import { ConfirmSubject, ErrorBanner, PickerRow, TextField } from '../ui'

const topics: Readonly<Record<ProjectGuidelineTopic, StudioMessageKey>> = {
    language: studioKey('memory_topic_language'),
    tone: studioKey('memory_topic_tone'),
    length: studioKey('memory_topic_length'),
    format: studioKey('memory_topic_format'),
    audience: studioKey('memory_topic_audience'),
    channels: studioKey('memory_topic_channels'),
    scheduling: studioKey('memory_topic_scheduling'),
    workflow: studioKey('memory_topic_workflow'),
    other: studioKey('memory_topic_other'),
    emoji: studioKey('guideline_topic_emoji'),
    vocabulary: studioKey('guideline_topic_vocabulary'),
}

const refusals: Readonly<Record<string, StudioMessageKey>> = {
    guidelines_full: studioKey('guideline_full'),
    guideline_changed: studioKey('guideline_changed'),
}

/** Where a rule comes from: the posts they chose, the words they said, or who wrote it. */
function guidelineOrigin(guideline: Guideline, locale: MobileLocale, say: Say): string {
    const date = formatDate(locale, guideline.updatedAt)
    const posts = guideline.origins?.length ?? 0
    if (posts > 0) return say('guideline_posts_label', { count: posts, date })
    if (guideline.basis !== null)
        return say('guideline_words_label', { basis: guideline.basis, date })
    return guideline.createdByName === null
        ? date
        : say('guideline_added', { author: guideline.createdByName, date })
}

/** The server's own limit on the channels of one guideline. */
const MAX_CHANNELS = 10

type Opened =
    | { readonly kind: 'guideline'; readonly guideline: Guideline | null }
    | { readonly kind: 'delete'; readonly guideline: Guideline }

/** How the Assistant and the bots write for a project: its methods, then its guidelines. */
export function HowTheyWrite({ projectId }: { readonly projectId: string }) {
    const { say, theme, locale, client, connection, expireSession } = useApp()
    const router = useRouter()
    const [opened, setOpened] = useState<Opened | null>(null)
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const rules = useCachedQuery(
        client === null ? null : `${queryKeys.projectSettings(projectId)}:guidelines`,
        () => readGuidelines(client!, projectId)
    )
    const methods = useCachedQuery(
        connection === null ? null : `${queryKeys.projectMethods(projectId)}:${locale}`,
        signal => readMethods(connection!, projectId, locale, signal)
    )
    const channels = useCachedQuery(
        client === null ? null : queryKeys.channels(projectId),
        signal => listChannels(client!, projectId, signal)
    )
    const channelName = (id: string) =>
        channels.data?.find(channel => channel.id === id)?.name ??
        say('guideline_unavailable_channel')

    async function change(work: () => Promise<unknown>) {
        if (busy) return
        setBusy(true)
        setError(null)
        try {
            await work()
            setOpened(null)
        } catch (caught) {
            if (isAuthenticationError(caught)) void expireSession()
            const code = caught instanceof MobileApiError ? caught.code : ''
            setError(say(refusals[code] ?? studioKey('guideline_save_error')))
        } finally {
            setBusy(false)
            queryCache.invalidate(queryKeys.projectSettings(projectId))
            queryCache.invalidate(queryKeys.projectMethods(projectId))
        }
    }
    const open = (next: Opened) => {
        setError(null)
        setOpened(next)
    }
    const canManage = rules.data?.canManage === true
    const used = methods.data?.methods ?? []
    // Those about the same thing stay together.
    const guidelines = projectGuidelineTopics.flatMap(topic =>
        (rules.data?.guidelines ?? []).filter(guideline => guideline.topic === topic)
    )
    const read = (method: ProjectMethod, correct = false) =>
        router.push({
            pathname: '/project-method',
            params: { projectId, method: method.id, ...(correct ? { correct: '1' } : {}) },
        })
    return (
        <View style={{ gap: 14, marginTop: 14 }}>
            <View style={{ gap: 4 }}>
                <Words strong>{say('project_bots_write_title')}</Words>
                <Words muted small>
                    {say('project_bots_write_note')}
                </Words>
            </View>
            {error === null || opened !== null ? null : <ErrorBanner message={error} />}
            <GroupedSection>
                {used.map(method => (
                    <Line
                        key={method.id}
                        icon="book"
                        title={method.name}
                        note={methodOrigin(method, say, locale)}
                        onPress={() => read(method)}
                        {...(canManage
                            ? {
                                  onCorrect: () => read(method, true),
                                  onRemove: () =>
                                      void change(async () => {
                                          await removeMethod(connection!, projectId, method.id)
                                      }),
                              }
                            : {})}
                    />
                ))}
                {guidelines.map(guideline => (
                    <Line
                        key={guideline.id}
                        icon="chat"
                        title={guideline.statement}
                        note={[
                            guidelineOrigin(guideline, locale, say),
                            ...(guideline.channelIds === null
                                ? []
                                : [formatList(locale, guideline.channelIds.map(channelName))]),
                            ...(guideline.origins ?? []).map(({ title }) => title),
                        ].join('\n')}
                        {...(canManage
                            ? {
                                  onPress: () => open({ kind: 'guideline', guideline }),
                                  onCorrect: () => open({ kind: 'guideline', guideline }),
                                  onRemove: () => open({ kind: 'delete', guideline }),
                              }
                            : {})}
                    />
                ))}
                {methods.data == null ? null : (
                    <SettingsRow
                        icon={<SolarIcon name="plus" color={theme.muted} size={22} />}
                        label={say(
                            canManage
                                ? studioKey('method_label')
                                : studioKey('method_library_title')
                        )}
                        onPress={() =>
                            router.push({ pathname: '/project-methods', params: { projectId } })
                        }
                    />
                )}
                {canManage ? (
                    <SettingsRow
                        icon={<SolarIcon name="plus" color={theme.muted} size={22} />}
                        label={say('guideline_label')}
                        showChevron={false}
                        onPress={() => open({ kind: 'guideline', guideline: null })}
                    />
                ) : null}
            </GroupedSection>
            <BottomSheet
                visible={opened !== null}
                onClose={() => setOpened(null)}
                canDismiss={() => !busy}
                title={
                    opened === null
                        ? ''
                        : say(
                              opened.kind === 'delete'
                                  ? studioKey('guideline_confirm_delete')
                                  : opened.guideline === null
                                    ? studioKey('guideline_add')
                                    : studioKey('guideline_statement')
                          )
                }>
                {error === null ? null : <ErrorBanner message={error} />}
                {opened?.kind === 'guideline' ? (
                    <GuidelinePanel
                        key={opened.guideline?.id ?? 'new'}
                        guideline={opened.guideline}
                        channels={channels.data ?? []}
                        channelName={channelName}
                        busy={busy}
                        onSave={input =>
                            void change(() =>
                                saveGuideline(client!, projectId, input, opened.guideline)
                            )
                        }
                        onDelete={guideline => open({ kind: 'delete', guideline })}
                    />
                ) : opened?.kind === 'delete' ? (
                    <View style={{ gap: 12 }}>
                        <ConfirmSubject title={opened.guideline.statement} />
                        <ActionButton
                            variant="destructive"
                            label={say('guideline_confirm_delete')}
                            loading={busy}
                            onPress={() =>
                                void change(() =>
                                    deleteGuideline(client!, projectId, opened.guideline)
                                )
                            }
                        />
                    </View>
                ) : null}
            </BottomSheet>
        </View>
    )
}

/** One method or one guideline, with what can be done with it. */
function Line({
    icon,
    title,
    note,
    onPress,
    onCorrect,
    onRemove,
}: {
    readonly icon: 'book' | 'chat'
    readonly title: string
    readonly note: string
    readonly onPress?: () => void
    readonly onCorrect?: () => void
    readonly onRemove?: () => void
}) {
    const { say, theme } = useApp()
    return (
        <View style={{ flexDirection: 'row', alignItems: 'center', paddingEnd: 6 }}>
            <Pressable
                accessibilityRole={onPress === undefined ? 'text' : 'button'}
                disabled={onPress === undefined}
                onPress={onPress}
                style={({ pressed }) => ({
                    flex: 1,
                    flexDirection: 'row',
                    gap: 14,
                    paddingStart: 14,
                    paddingVertical: 12,
                    opacity: pressed ? 0.6 : 1,
                })}>
                <View style={{ paddingTop: 2 }}>
                    <SolarIcon name={icon} color={theme.muted} size={20} />
                </View>
                <View style={{ flex: 1, gap: 1 }}>
                    <Words>{title}</Words>
                    <Words muted small>
                        {note}
                    </Words>
                </View>
            </Pressable>
            {onCorrect === undefined || onRemove === undefined ? null : (
                <Menu
                    label={`${say('performance_more_actions')}, ${title}`}
                    groups={[
                        [
                            {
                                id: 'correct',
                                icon: 'pen',
                                label: say('voice_correct_button'),
                                onPress: onCorrect,
                            },
                            {
                                id: 'remove',
                                icon: 'trash',
                                destructive: true,
                                label: say('common_remove'),
                                onPress: onRemove,
                            },
                        ],
                    ]}
                    style={{
                        width: 44,
                        height: 44,
                        alignItems: 'center',
                        justifyContent: 'center',
                    }}>
                    <SolarIcon name="dots" color={theme.muted} size={22} />
                </Menu>
            )}
        </View>
    )
}

function GuidelinePanel({
    guideline,
    channels,
    channelName,
    busy,
    onSave,
    onDelete,
}: {
    readonly guideline: Guideline | null
    readonly channels: readonly { readonly id: string }[]
    readonly channelName: (id: string) => string
    readonly busy: boolean
    readonly onSave: (input: Pick<Guideline, 'topic' | 'statement' | 'channelIds'>) => void
    readonly onDelete: (guideline: Guideline) => void
}) {
    const { say, locale } = useApp()
    const [topic, setTopic] = useState<ProjectGuidelineTopic>(guideline?.topic ?? 'tone')
    const [statement, setStatement] = useState(guideline?.statement ?? '')
    const [chosen, setChosen] = useState<readonly string[]>(guideline?.channelIds ?? [])
    const [choosing, setChoosing] = useState<'topic' | 'channels' | null>(null)
    const choose = (list: 'topic' | 'channels') => {
        Keyboard.dismiss()
        setChoosing(choosing === list ? null : list)
    }
    // A channel the project no longer has stays listed, so that it can be taken off.
    const options = [...new Set([...channels.map(({ id }) => id), ...chosen])]
    return (
        <View style={{ gap: 14 }}>
            <TextField
                multiline
                label={say('guideline_statement')}
                value={statement}
                onChangeText={text => setStatement(text.slice(0, projectGuidelineMaxLength))}
                placeholder={say('guideline_example')}
                autoCapitalize="sentences"
                editable={!busy}
            />
            <PickerRow
                label={say('memory_topic_label')}
                value={say(topics[topic])}
                onPress={() => choose('topic')}
            />
            {choosing === 'topic'
                ? projectGuidelineTopics.map(id => (
                      <ChoiceRow
                          key={id}
                          only
                          label={say(topics[id])}
                          checked={id === topic}
                          onPress={() => {
                              setTopic(id)
                              setChoosing(null)
                          }}
                      />
                  ))
                : null}
            {options.length === 0 ? null : (
                <PickerRow
                    label={say('nav_channels')}
                    value={
                        chosen.length === 0
                            ? say('guideline_all_channels')
                            : say('guideline_selected_channels', {
                                  count: formatLocaleNumber(locale, chosen.length),
                              })
                    }
                    onPress={() => choose('channels')}
                />
            )}
            {choosing === 'channels'
                ? options.map(id => (
                      <ChoiceRow
                          key={id}
                          label={channelName(id)}
                          checked={chosen.includes(id)}
                          disabled={chosen.length >= MAX_CHANNELS && !chosen.includes(id)}
                          onPress={() =>
                              setChosen(now =>
                                  now.includes(id) ? now.filter(one => one !== id) : [...now, id]
                              )
                          }
                      />
                  ))
                : null}
            <ActionButton
                label={say('common_save')}
                loading={busy}
                disabled={busy || statement.trim() === ''}
                onPress={() =>
                    onSave({
                        topic,
                        statement: statement.trim(),
                        channelIds: chosen.length === 0 ? null : chosen,
                    })
                }
            />
            {guideline === null ? null : (
                <ActionButton
                    variant="ghost"
                    label={say('common_delete')}
                    disabled={busy}
                    onPress={() => onDelete(guideline)}
                />
            )}
        </View>
    )
}
