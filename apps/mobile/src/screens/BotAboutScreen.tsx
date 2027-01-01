import { modelLabel } from '@postdot/core/assistant-models'
import type { AssistantReasoningLevel } from '@postdot/core/assistant-models'
import type { PermissionChoice } from '@postdot/core/assistant-permissions'
import {
    dotAmountOf,
    dotAmounts,
    type Dot,
    type DotAmount,
    type DotEntry,
    type DotMemory,
    type DotPermissions,
    type DotWaking,
} from '@postdot/core/bot-conversation'
import { botInitiatives, botNameMax, botPurposeMax, type BotInitiative } from '@postdot/core/bots'
import { useRouter } from 'expo-router'
import { useEffect, useEffectEvent, useState, type ReactNode } from 'react'
import { Pressable, Text, TextInput, View } from 'react-native'
import { KeyboardAvoidingView } from 'react-native-keyboard-controller'
import { SafeAreaView } from 'react-native-safe-area-context'

import { ModelPage } from '../components/assistant/ModelPage'
import { BotFace } from '../components/bots/BotFace'
import { BotGone } from '../components/bots/BotGone'
import {
    FacePicker,
    Heading,
    LevelPicker,
    ProjectPicker,
    Quiet,
    Segments,
} from '../components/bots/BotPickers'
import { askToRemove } from '../components/bots/remove-bot'
import { useBot, useBotProjects } from '../components/bots/use-bots'
import { SolarIcon, type IconName } from '../components/Icon'
import { LoadError } from '../components/LoadError'
import { ActionButton } from '../components/primitives/ActionButton'
import { Disclosure } from '../components/primitives/Disclosure'
import { GroupedSection } from '../components/primitives/GroupedSection'
import { Menu } from '../components/primitives/Menu'
import { MenuRow } from '../components/primitives/MenuRow'
import { PageScroll, PageSection } from '../components/primitives/PageScroll'
import { SettingsRow } from '../components/primitives/SettingsRow'
import { SwitchRow } from '../components/primitives/SwitchRow'
import { TimeRow } from '../components/TimeRow'
import { showToast } from '../components/Toast'
import { LoadingRow } from '../components/ui'
import { isAuthenticationError } from '../lib/api'
import { askBefore, askName } from '../lib/ask'
import { readChatStatus } from '../lib/assistant-chat'
import { choiceLabels, familyLabels } from '../lib/assistant-permissions'
import {
    botPictureSource,
    changeBot,
    exportBotMemory,
    forgetBotFact,
    percent,
    readBotMemory,
    readBotPermissions,
    readBotWaking,
    setBotPicture,
    shortDay,
    wakeupLabel,
    watchLabel,
} from '../lib/bots'
import { formatList } from '../lib/list-format'
import { readMethods } from '../lib/methods'
import { readGuidelines } from '../lib/project-settings'
import { readSources } from '../lib/project-sources'
import { queryKeys } from '../lib/query-cache'
import { saveTextFile } from '../lib/share'
import { useApp } from '../lib/state'
import { studioKey, type StudioMessageKey } from '../lib/studio-messages'
import { contentTextStyle } from '../lib/text-direction'
import { fontFor, RADIUS } from '../lib/theme'
import { useCachedQuery, type CachedQuery } from '../lib/use-query'

type Change = (
    method: Parameters<typeof changeBot>[2],
    path?: string,
    body?: unknown
) => Promise<boolean>

/** What a bot is after, what it remembers, what wakes it and what it may do; the rest one step below. */
export function BotAboutScreen({
    botId,
    onClose,
}: {
    readonly botId: string
    readonly onClose: () => void
}) {
    const { theme } = useApp()
    const { list, bot } = useBot(botId)
    if (bot === undefined) return <BotGone list={list} onClose={onClose} />
    return (
        <SafeAreaView
            style={{ flex: 1, backgroundColor: theme.background }}
            edges={['top', 'bottom', 'left', 'right']}>
            <About key={bot.id} bot={bot} onClose={onClose} />
        </SafeAreaView>
    )
}

function About({ bot, onClose }: { readonly bot: Dot; readonly onClose: () => void }) {
    const { say, theme, locale, rtl, connection, expireSession } = useApp()
    const projects = useBotProjects(bot)
    const memory = useCachedQuery(queryKeys.botMemory(bot.id), () =>
        readBotMemory(connection!, bot.id)
    )
    const waking = useCachedQuery(queryKeys.botWaking(bot.id), () =>
        readBotWaking(connection!, bot.id)
    )
    const permissions = useCachedQuery(queryKeys.botPermissions(bot.id), () =>
        readBotPermissions(connection!, bot.id)
    )
    const [pending, setPending] = useState(false)
    /** Tells whether it was changed. */
    const change: Change = async (method, path, body) => {
        setPending(true)
        try {
            await changeBot(connection!, bot.id, method, path, body)
            return true
        } catch (caught) {
            if (isAuthenticationError(caught)) void expireSession()
            else showToast(say('dot_save_failed_label'))
            return false
        } finally {
            setPending(false)
        }
    }
    const paused = bot.state === 'paused'
    return (
        <>
            <View
                style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 8,
                    paddingStart: 4,
                    paddingEnd: 16,
                    minHeight: 60,
                }}>
                <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={say('dot_back_label')}
                    onPress={onClose}
                    style={({ pressed }) => ({
                        width: 48,
                        height: 48,
                        alignItems: 'center',
                        justifyContent: 'center',
                        opacity: pressed ? 0.6 : 1,
                    })}>
                    <SolarIcon name="arrowLeft" color={theme.ink} size={22} mirrored={rtl} />
                </Pressable>
                <BotFace bot={bot} size={34} />
                <View style={{ flex: 1 }}>
                    <Text
                        accessibilityRole="header"
                        numberOfLines={1}
                        style={{
                            alignSelf: 'flex-start',
                            color: theme.ink,
                            fontFamily: fontFor(600, locale),
                            fontSize: 19,
                            ...contentTextStyle(bot.name),
                        }}>
                        {bot.name}
                    </Text>
                </View>
                <ActionButton
                    variant="secondary"
                    label={paused ? say('dot_resume_button') : say('dot_pause_button')}
                    disabled={pending}
                    onPress={() => void change('POST', paused ? '/resume' : '/pause')}
                />
            </View>
            <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding">
                <PageScroll
                    keyboardShouldPersistTaps="handled"
                    contentContainerStyle={{
                        width: '100%',
                        maxWidth: 720,
                        alignSelf: 'center',
                        gap: 24,
                        padding: 16,
                        paddingTop: 8,
                        paddingBottom: 32,
                    }}>
                    <GroupedSection title={say('dot_purpose_label')}>
                        <Sentence
                            label={say('dot_purpose_label')}
                            value={bot.purpose}
                            empty={say('dot_purpose_hint')}
                            maxLength={botPurposeMax}
                            onSave={text =>
                                change('PATCH', '', { purpose: text === '' ? null : text })
                            }
                        />
                    </GroupedSection>
                    <Loaded query={memory} title={say('dot_direction_title')}>
                        {({ directions }) => (
                            <GroupedSection title={say('dot_direction_title')}>
                                {projects.length === 0 ? (
                                    <Empty>{say('dot_closed_message', { name: bot.name })}</Empty>
                                ) : (
                                    projects.map(({ id, name }) => (
                                        <Direction
                                            key={id}
                                            bot={bot}
                                            project={name}
                                            alone={projects.length === 1}
                                            direction={directions.find(
                                                ({ projectId }) => projectId === id
                                            )}
                                            onSave={text =>
                                                change(
                                                    'PUT',
                                                    `/directions/${encodeURIComponent(id)}`,
                                                    { statement: text === '' ? null : text }
                                                )
                                            }
                                        />
                                    ))
                                )}
                            </GroupedSection>
                        )}
                    </Loaded>
                    <Sources projects={projects} />
                    <Loaded query={memory} title={say('dot_memory_title')}>
                        {data => (
                            <Memory
                                bot={bot}
                                memory={data}
                                several={projects.length > 1}
                                change={change}
                            />
                        )}
                    </Loaded>
                    <Loaded query={waking} title={say('dot_waking_title')}>
                        {data => (
                            <Waking bot={bot} waking={data} pending={pending} change={change} />
                        )}
                    </Loaded>
                    {bot.initiative === undefined ? null : (
                        <PageSection title={say('dot_initiative_label')}>
                            <Heading>{say('dot_initiative_label')}</Heading>
                            <Segments
                                label={say('dot_initiative_label')}
                                options={botInitiatives.map(value => ({
                                    value,
                                    label: say(INITIATIVES[value].name),
                                }))}
                                value={bot.initiative}
                                hint={say(INITIATIVES[bot.initiative].note)}
                                disabled={pending}
                                onChange={initiative => void change('PATCH', '', { initiative })}
                            />
                        </PageSection>
                    )}
                    <Loaded query={permissions} title={say('dot_may_title')}>
                        {data => (
                            <Permissions permissions={data} pending={pending} change={change} />
                        )}
                    </Loaded>
                    <Settings bot={bot} pending={pending} change={change} onClose={onClose} />
                </PageScroll>
            </KeyboardAvoidingView>
        </>
    )
}

/** What it reads in each project, which is the project's and not its own. */
function Sources({
    projects,
}: {
    readonly projects: readonly { readonly id: string; readonly name: string }[]
}) {
    const { say } = useApp()
    /** The projects this server keeps no sources for: nothing leads there. */
    const [without, setWithout] = useState<ReadonlySet<string>>(new Set())
    const shown = projects.filter(({ id }) => !without.has(id))
    if (shown.length === 0) return null
    return (
        <GroupedSection title={say('source_bot_title')}>
            {shown.map(project => (
                <SourcesRow
                    key={project.id}
                    project={project}
                    onNone={() => setWithout(now => new Set([...now, project.id]))}
                />
            ))}
        </GroupedSection>
    )
}

function WritingRow({
    project,
}: {
    readonly project: { readonly id: string; readonly name: string }
}) {
    const { say, theme, locale, connection, client } = useApp()
    const router = useRouter()
    const methods = useCachedQuery(
        connection === null ? null : `${queryKeys.projectMethods(project.id)}:${locale}`,
        signal => readMethods(connection!, project.id, locale, signal)
    ).data?.methods
    const rules = useCachedQuery(
        client === null ? null : `${queryKeys.projectSettings(project.id)}:guidelines`,
        () => readGuidelines(client!, project.id)
    ).data?.guidelines
    const counts = [
        ...(methods === undefined || methods.length === 0
            ? []
            : [say('method_count', { count: methods.length })]),
        ...(rules === undefined || rules.length === 0
            ? []
            : [say('guideline_count', { count: rules.length })]),
    ]
    return (
        <SettingsRow
            label={
                counts.length === 0
                    ? project.name
                    : `${project.name}, ${formatList(locale, counts)}`
            }
            icon={<SolarIcon name="book" color={theme.muted} size={22} />}
            onPress={() =>
                router.push({ pathname: '/project-bots', params: { projectId: project.id } })
            }
        />
    )
}

function SourcesRow({
    project,
    onNone,
}: {
    readonly project: { readonly id: string; readonly name: string }
    readonly onNone: () => void
}) {
    const { say, theme, locale, rtl, connection } = useApp()
    const router = useRouter()
    const query = useCachedQuery(`${queryKeys.projectSources(project.id)}:row`, signal =>
        readSources(connection!, project.id, signal)
    )
    const none = query.data === null
    const tell = useEffectEvent(onNone)
    useEffect(() => {
        if (none) tell()
    }, [none])
    const sources = query.data?.sources
    const some = sources !== undefined && sources.length > 0
    const title = some
        ? `${project.name}, ${say('source_count', { count: sources.length })}`
        : project.name
    const about =
        sources === undefined
            ? ''
            : some
              ? formatList(
                    locale,
                    sources.map(source => source.name)
                )
              : say('source_bot_empty_message', { project: project.name })
    return (
        <Pressable
            accessibilityRole="button"
            onPress={() =>
                router.push({ pathname: '/project-bots', params: { projectId: project.id } })
            }
            style={({ pressed }) => ({
                flexDirection: 'row',
                alignItems: 'center',
                gap: 12,
                minHeight: 56,
                paddingHorizontal: 14,
                paddingVertical: 12,
                backgroundColor: pressed ? theme.recessed : 'transparent',
            })}>
            <View style={{ flex: 1, gap: 2 }}>
                <Text
                    style={{
                        alignSelf: 'flex-start',
                        color: theme.ink,
                        fontFamily: fontFor(500, locale),
                        fontSize: 16,
                        lineHeight: 22,
                        writingDirection: rtl ? 'rtl' : 'ltr',
                    }}>
                    {title}
                </Text>
                {about === '' ? null : (
                    <Text
                        numberOfLines={3}
                        style={{
                            alignSelf: 'flex-start',
                            color: theme.muted,
                            fontFamily: fontFor(400, locale),
                            fontSize: 14,
                            lineHeight: 20,
                            ...contentTextStyle(about),
                        }}>
                        {about}
                    </Text>
                )}
            </View>
            <SolarIcon name={rtl ? 'chevronLeft' : 'chevronRight'} color={theme.muted} size={18} />
        </Pressable>
    )
}

/** What is read from the server under its title, or that it could not be. */
function Loaded<Data>({
    query,
    title,
    children,
}: {
    readonly query: CachedQuery<Data>
    readonly title: string
    readonly children: (data: Data) => ReactNode
}) {
    const { t } = useApp()
    if (query.data !== undefined) return children(query.data)
    return (
        <View style={{ gap: 8 }}>
            <Heading>{title}</Heading>
            {query.error === null ? (
                <LoadingRow label={t('common_loading')} />
            ) : (
                <LoadError query={query} />
            )}
        </View>
    )
}

function Empty({ children }: { readonly children: string }) {
    return (
        <View style={{ paddingHorizontal: 12, paddingVertical: 14 }}>
            <Quiet>{children}</Quiet>
        </View>
    )
}

/** A sentence written over in the place where it is read. */
function InPlace({
    label,
    value,
    placeholder,
    maxLength,
    onSave,
    onClose,
}: {
    readonly label: string
    readonly value: string
    readonly placeholder?: string
    readonly maxLength: number
    readonly onSave: (text: string) => Promise<boolean>
    readonly onClose: () => void
}) {
    const { say, theme, locale } = useApp()
    const [text, setText] = useState(value)
    const [saving, setSaving] = useState(false)
    async function save() {
        setSaving(true)
        if (await onSave(text.trim())) onClose()
        else setSaving(false)
    }
    return (
        <View style={{ gap: 10, padding: 12 }}>
            <TextInput
                autoFocus
                multiline
                accessibilityLabel={label}
                value={text}
                maxLength={maxLength}
                placeholder={placeholder}
                placeholderTextColor={theme.muted}
                onChangeText={typed => setText(typed.replace(/\s*\n\s*/gu, ' '))}
                style={{
                    minHeight: 72,
                    padding: 12,
                    borderRadius: RADIUS,
                    backgroundColor: theme.recessed,
                    color: theme.ink,
                    fontFamily: fontFor(400, locale),
                    fontSize: 16,
                    lineHeight: 23,
                    textAlignVertical: 'top',
                    ...contentTextStyle(text || placeholder),
                }}
            />
            <View style={{ flexDirection: 'row', gap: 8 }}>
                <ActionButton
                    label={say('common_save')}
                    loading={saving}
                    onPress={() => void save()}
                />
                <ActionButton
                    variant="ghost"
                    label={say('common_cancel')}
                    disabled={saving}
                    onPress={onClose}
                />
            </View>
        </View>
    )
}

/** One sentence somebody may write over: pressed anywhere, it opens where it stands. */
function Sentence({
    label,
    above,
    value,
    empty,
    below,
    maxLength,
    onSave,
}: {
    readonly label: string
    readonly above?: string | undefined
    readonly value: string | null
    readonly empty: string
    readonly below?: ReactNode
    readonly maxLength: number
    readonly onSave: (text: string) => Promise<boolean>
}) {
    const { say, theme, locale } = useApp()
    const [editing, setEditing] = useState(false)
    if (editing)
        return (
            <InPlace
                label={label}
                value={value ?? ''}
                placeholder={empty}
                maxLength={maxLength}
                onSave={onSave}
                onClose={() => setEditing(false)}
            />
        )
    const shown = value ?? empty
    return (
        <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${say('common_edit')}, ${label}. ${shown}`}
            onPress={() => setEditing(true)}
            style={({ pressed }) => ({
                flexDirection: 'row',
                alignItems: 'flex-start',
                gap: 12,
                minHeight: 52,
                paddingHorizontal: 16,
                paddingVertical: 14,
                backgroundColor: pressed ? theme.recessed : 'transparent',
            })}>
            <View style={{ flex: 1, gap: 3 }}>
                {above === undefined ? null : (
                    <Text
                        style={{
                            color: theme.muted,
                            fontFamily: fontFor(400, locale),
                            fontSize: 13,
                            lineHeight: 18,
                            ...contentTextStyle(above),
                        }}>
                        {above}
                    </Text>
                )}
                <Text
                    style={{
                        color: value === null ? theme.muted : theme.ink,
                        fontFamily: fontFor(value === null ? 400 : 500, locale),
                        fontSize: value === null ? 15 : 16,
                        lineHeight: 23,
                        ...contentTextStyle(shown),
                    }}>
                    {shown}
                </Text>
                {below}
            </View>
            <SolarIcon name="pen" color={theme.muted} size={18} />
        </Pressable>
    )
}

/** Where something comes from, which opens the message that says it. */
function Source({
    bot,
    messageId,
    children,
}: {
    readonly bot: Dot
    readonly messageId: number | null
    readonly children: string
}) {
    const { theme, locale } = useApp()
    const router = useRouter()
    const words = (
        <Text
            style={{
                color: theme.muted,
                fontFamily: fontFor(400, locale),
                fontSize: 13,
                lineHeight: 19,
                ...(messageId === null ? {} : { textDecorationLine: 'underline' }),
            }}>
            {children}
        </Text>
    )
    if (messageId === null) return words
    return (
        <Pressable
            accessibilityRole="link"
            hitSlop={10}
            onPress={() =>
                // Back to the conversation this page stands on, not over it once more.
                router.dismissTo({
                    pathname: '/bots/[botId]',
                    params: { botId: bot.id, line: String(messageId) },
                })
            }
            style={({ pressed }) => ({ alignSelf: 'flex-start', opacity: pressed ? 0.6 : 1 })}>
            {words}
        </Pressable>
    )
}

function Direction({
    bot,
    project,
    alone,
    direction,
    onSave,
}: {
    readonly bot: Dot
    readonly project: string
    readonly alone: boolean
    readonly direction: DotMemory['directions'][number] | undefined
    readonly onSave: (text: string) => Promise<boolean>
}) {
    const { say, locale } = useApp()
    return (
        <Sentence
            label={`${say('dot_direction_title')}, ${project}`}
            above={alone ? undefined : project}
            value={direction?.statement ?? null}
            empty={say('dot_direction_empty_message', { project })}
            maxLength={500}
            onSave={onSave}
            below={
                direction === undefined ? null : (
                    <Source
                        bot={bot}
                        messageId={direction.author === 'dot' ? null : direction.messageId}>
                        {direction.author === 'dot'
                            ? say('dot_direction_guess_note', { name: bot.name })
                            : say('dot_source_said_label', {
                                  date: shortDay(locale, direction.updatedAt),
                              })}
                    </Source>
                )
            }
        />
    )
}

const ENTRIES_SHOWN = 8

function Memory({
    bot,
    memory,
    several,
    change,
}: {
    readonly bot: Dot
    readonly memory: DotMemory
    readonly several: boolean
    readonly change: Change
}) {
    const { say } = useApp()
    const projects = useBotProjects(bot)
    const [every, setEvery] = useState(false)
    // What the person said or wrote; their answers to cards and what became of posts are summed up.
    const entries = memory.entries
        .filter(entry => entry.closedAt === null && entry.source !== 'event' && entry.open)
        .sort((left, right) => right.since - left.since)
    const shown = every ? entries : entries.slice(0, ENTRIES_SHOWN)
    return (
        <View style={{ gap: 8 }}>
            <GroupedSection title={say('dot_memory_title')}>
                {projects.length > 0 ? <Empty>{say('dot_writes_title')}</Empty> : null}
                {projects.map(project => (
                    <WritingRow key={project.id} project={project} />
                ))}
                {entries.length === 0 && projects.length === 0 ? (
                    <Empty>{say('dot_memory_empty', { name: bot.name })}</Empty>
                ) : null}
                {shown.map(entry => (
                    <Entry
                        key={entry.id}
                        bot={bot}
                        entry={entry}
                        several={several}
                        change={change}
                    />
                ))}
                {shown.length < entries.length ? (
                    <SettingsRow
                        label={say('assistant_approval_all', { count: entries.length })}
                        showChevron={false}
                        onPress={() => setEvery(true)}
                    />
                ) : null}
            </GroupedSection>
            <Quiet>
                {bot.learning && !memory.learns
                    ? say('dot_memory_off_message', { name: bot.name })
                    : say('dot_memory_note')}
            </Quiet>
        </View>
    )
}

function Entry({
    bot,
    entry,
    several,
    change,
}: {
    readonly bot: Dot
    readonly entry: DotEntry
    readonly several: boolean
    readonly change: Change
}) {
    const { say, t, theme, locale, connection, expireSession } = useApp()
    const [editing, setEditing] = useState(false)
    const path = `/memory/${encodeURIComponent(entry.id)}`
    const correct = (statement: string, hidden = entry.private) =>
        change('PATCH', path, { statement, private: hidden })
    const forget = (messages: boolean) =>
        askBefore(
            {
                title: say('dot_memory_forget_title'),
                detail: messages
                    ? say('dot_memory_forget_messages_label')
                    : say('dot_memory_forget_description', { name: bot.name }),
                yes: say('dot_memory_forget_button'),
                no: t('common_cancel'),
            },
            () =>
                void forgetBotFact(connection!, bot.id, entry.id, messages).catch(caught => {
                    if (isAuthenticationError(caught)) void expireSession()
                    else showToast(say('dot_save_failed_label'))
                })
        )
    if (editing)
        return (
            <InPlace
                label={say('dot_memory_fact_label')}
                value={entry.statement}
                maxLength={300}
                onSave={text => (text === '' ? Promise.resolve(true) : correct(text))}
                onClose={() => setEditing(false)}
            />
        )
    const date = shortDay(locale, entry.messageAt ?? entry.createdAt)
    const about = [
        ...(entry.private ? [say('dot_memory_private_label')] : []),
        ...(several && entry.projectName !== null ? [entry.projectName] : []),
    ]
    const quiet = {
        color: theme.muted,
        fontFamily: fontFor(400, locale),
        fontSize: 13,
        lineHeight: 19,
    }
    return (
        <View style={{ flexDirection: 'row', paddingStart: 16, paddingVertical: 8 }}>
            <View style={{ flex: 1, gap: 2, paddingVertical: 4 }}>
                <Text
                    style={{
                        color: theme.ink,
                        fontFamily: fontFor(500, locale),
                        fontSize: 15,
                        lineHeight: 22,
                        ...contentTextStyle(entry.statement),
                    }}>
                    {entry.statement}
                </Text>
                {about.length === 0 ? null : (
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
                        {entry.private ? (
                            <SolarIcon name="lock" color={theme.muted} size={14} />
                        ) : null}
                        <Text style={{ ...quiet, flexShrink: 1 }}>{formatList(locale, about)}</Text>
                    </View>
                )}
                <Source bot={bot} messageId={entry.messageId}>
                    {entry.source === 'person'
                        ? say('dot_source_written_label', { date })
                        : entry.onRefusal
                          ? say('dot_source_refused_label', { date })
                          : say('dot_source_said_label', { date })}
                </Source>
                {entry.disputedAt === null ? null : (
                    <Text style={quiet}>{say('dot_memory_disputed_note')}</Text>
                )}
            </View>
            <Menu
                label={say('dot_memory_menu_label')}
                style={{ width: 48, height: 48, alignItems: 'center', justifyContent: 'center' }}
                groups={[
                    [
                        {
                            id: 'correct',
                            icon: 'pen',
                            label: say('dot_memory_correct_button'),
                            onPress: () => setEditing(true),
                        },
                        {
                            id: 'private',
                            icon: 'lock',
                            label: entry.private
                                ? say('dot_memory_public_button')
                                : say('dot_memory_private_button'),
                            onPress: () => void correct(entry.statement, !entry.private),
                        },
                    ],
                    [
                        {
                            id: 'forget',
                            icon: 'trash',
                            destructive: true,
                            label: say('dot_memory_forget_button'),
                            onPress: () => forget(false),
                        },
                        {
                            id: 'messages',
                            icon: 'trash',
                            destructive: true,
                            label: say('dot_memory_forget_messages_label'),
                            onPress: () => forget(true),
                        },
                    ],
                ]}>
                <SolarIcon name="dots" color={theme.muted} size={20} />
            </Menu>
        </View>
    )
}

const WATCHES: Readonly<Record<DotWaking['watches'][number]['kind'], IconName>> = {
    comment: 'chatRound',
    published: 'calendarCheck',
    failed: 'alert',
    results: 'chart',
    article: 'rss',
}

function Waking({
    bot,
    waking,
    pending,
    change,
}: {
    readonly bot: Dot
    readonly waking: DotWaking
    readonly pending: boolean
    readonly change: Change
}) {
    const { say, theme, locale } = useApp()
    const projects = useBotProjects(bot)
    const rows: readonly {
        readonly id: string
        readonly icon: IconName
        readonly title: string
        readonly detail: string
    }[] = [
        ...waking.wakeups.map(item => {
            const when = wakeupLabel(item, locale, say)
            return {
                id: item.id,
                icon: item.asked ? ('bell' as const) : ('clock' as const),
                title: item.why,
                detail: item.asked ? formatList(locale, [say('dot_reminder_label'), when]) : when,
            }
        }),
        ...waking.watches.map(item => {
            const where =
                projects.length > 1
                    ? (projects.find(({ id }) => id === item.projectId)?.name ?? '')
                    : ''
            return {
                id: item.id,
                icon: WATCHES[item.kind],
                title: watchLabel(item, locale, say),
                detail: [where, item.why].filter(part => part !== '').join(': '),
            }
        }),
    ]
    return (
        <GroupedSection title={say('dot_waking_title')}>
            {rows.length === 0 ? <Empty>{say('dot_waking_empty')}</Empty> : null}
            {rows.map(({ id, icon, title, detail }) => (
                <View
                    key={id}
                    style={{
                        flexDirection: 'row',
                        alignItems: 'center',
                        gap: 12,
                        paddingStart: 16,
                        paddingEnd: 4,
                        paddingVertical: 8,
                    }}>
                    <SolarIcon name={icon} color={theme.muted} size={20} />
                    <View style={{ flex: 1, gap: 2 }}>
                        <Text
                            style={{
                                color: theme.ink,
                                fontFamily: fontFor(400, locale),
                                fontSize: 15,
                                lineHeight: 21,
                                ...contentTextStyle(title),
                            }}>
                            {title}
                        </Text>
                        {detail === '' ? null : (
                            <Text
                                style={{
                                    color: theme.muted,
                                    fontFamily: fontFor(400, locale),
                                    fontSize: 13,
                                    lineHeight: 19,
                                    ...contentTextStyle(detail),
                                }}>
                                {detail}
                            </Text>
                        )}
                    </View>
                    <ActionButton
                        variant="ghost"
                        fontSize={14}
                        label={say('dot_waking_stop_button')}
                        accessibilityLabel={`${say('dot_waking_stop_button')}: ${title}`}
                        disabled={pending}
                        onPress={() => void change('DELETE', `/waking/${encodeURIComponent(id)}`)}
                    />
                </View>
            ))}
        </GroupedSection>
    )
}

function Permissions({
    permissions,
    pending,
    change,
}: {
    readonly permissions: DotPermissions
    readonly pending: boolean
    readonly change: Change
}) {
    const { say, theme, locale } = useApp()
    return (
        <PageSection title={say('dot_may_title')}>
            <Heading>{say('dot_may_title')}</Heading>
            {permissions.projects.map(({ projectId, name, level, families }) => {
                const path = `/permissions/${encodeURIComponent(projectId)}`
                return (
                    <View key={projectId} style={{ gap: 6, paddingBottom: 8 }}>
                        {permissions.projects.length === 1 ? null : (
                            <Text
                                style={{
                                    paddingHorizontal: 4,
                                    color: theme.ink,
                                    fontFamily: fontFor(500, locale),
                                    fontSize: 15,
                                    ...contentTextStyle(name),
                                }}>
                                {name}
                            </Text>
                        )}
                        <LevelPicker
                            label={`${say('dot_may_title')}, ${name}`}
                            level={level}
                            disabled={pending}
                            onChange={next => void change('PUT', path, { level: next })}
                        />
                        <Disclosure label={say('dot_may_detail_label')}>
                            <GroupedSection>
                                {families.map(({ family, choice }) => (
                                    <MenuRow
                                        key={family}
                                        fill
                                        label={say(familyLabels[family])}
                                        value={say(choiceLabels[choice])}
                                        disabled={pending}
                                        groups={[
                                            (['ask', 'alone'] as const).map(
                                                (value: PermissionChoice) => ({
                                                    id: value,
                                                    label: say(choiceLabels[value]),
                                                    selected: value === choice,
                                                    onPress: () => {
                                                        if (value !== choice)
                                                            void change('PUT', path, {
                                                                families: { [family]: value },
                                                            })
                                                    },
                                                })
                                            ),
                                        ]}
                                    />
                                ))}
                            </GroupedSection>
                        </Disclosure>
                    </View>
                )
            })}
        </PageSection>
    )
}

const INITIATIVES: Readonly<
    Record<BotInitiative, { readonly name: StudioMessageKey; readonly note: StudioMessageKey }>
> = {
    little: {
        name: studioKey('dot_initiative_little_label'),
        note: studioKey('dot_initiative_little_note'),
    },
    some: {
        name: studioKey('dot_initiative_some_label'),
        note: studioKey('dot_initiative_some_note'),
    },
    lot: {
        name: studioKey('dot_initiative_lot_label'),
        note: studioKey('dot_initiative_lot_note'),
    },
}

const AMOUNTS: Readonly<Record<DotAmount, StudioMessageKey>> = {
    little: studioKey('dot_monthly_little_label'),
    normal: studioKey('dot_monthly_normal_label'),
    much: studioKey('dot_monthly_much_label'),
    free: studioKey('dot_monthly_free_label'),
}

function Settings({
    bot,
    pending,
    change,
    onClose,
}: {
    readonly bot: Dot
    readonly pending: boolean
    readonly change: Change
    readonly onClose: () => void
}) {
    const app = useApp()
    const { say, t, locale, connection } = app
    const router = useRouter()
    const [choosing, setChoosing] = useState(false)
    const status = useCachedQuery(queryKeys.chatStatus(), () => readChatStatus(connection!), {
        ttlMs: 60_000,
    }).data
    const save = (body: object) => void change('PATCH', '', body)
    const connections = status?.connections ?? []
    const connectionId = bot.connectionId ?? status?.defaultConnectionId ?? ''
    const model = bot.model ?? status?.model ?? ''
    const provider = connections.find(({ id }) => id === connectionId)
    const known = provider?.models.find(({ id }) => id === model)
    const used =
        bot.monthlyTokens === null || bot.monthlyTokens === 0
            ? null
            : Math.min(1, bot.spentTokens / bot.monthlyTokens)
    const amount = dotAmountOf(bot.monthlyTokens)
    const { quiet } = bot

    async function exportMemory() {
        try {
            const kept = await exportBotMemory(connection!, bot.id)
            await saveTextFile(
                `${bot.name}.json`,
                'application/json',
                JSON.stringify(kept, null, 2)
            )
        } catch {
            showToast(t('pub_action_failed'))
        }
    }

    return (
        <>
            <Disclosure label={say('dot_settings_label')}>
                <View style={{ gap: 20 }}>
                    <PageSection title={say('dot_face_label')}>
                        <Heading>{say('dot_face_label')}</Heading>
                        <FacePicker
                            face={bot.face}
                            picture={botPictureSource(connection, bot)}
                            disabled={pending}
                            onFace={face => save({ face })}
                            onPicture={base64 =>
                                void setBotPicture(connection!, bot.id, base64).catch(() =>
                                    showToast(say('dot_picture_failed_message'))
                                )
                            }
                        />
                    </PageSection>
                    <PageSection title={say('nav_projects')}>
                        <Heading>{say('nav_projects')}</Heading>
                        <ProjectPicker
                            value={bot.projects}
                            disabled={pending}
                            onChange={projects => save({ projects })}
                        />
                    </PageSection>
                    <GroupedSection title={say('dot_manner_label')}>
                        <Sentence
                            label={say('dot_manner_label')}
                            value={bot.manner}
                            empty={say('dot_manner_hint')}
                            maxLength={1_000}
                            onSave={text =>
                                change('PATCH', '', { manner: text === '' ? null : text })
                            }
                        />
                    </GroupedSection>
                    <GroupedSection>
                        <SettingsRow
                            label={say('dot_name_label')}
                            value={bot.name}
                            onPress={() =>
                                askName(
                                    {
                                        title: say('dot_name_label'),
                                        value: bot.name,
                                        maxLength: botNameMax,
                                        yes: say('common_save'),
                                        no: t('common_cancel'),
                                    },
                                    name => name !== bot.name && save({ name })
                                )
                            }
                        />
                        {connections.length === 0 ? null : (
                            <SettingsRow
                                label={say('assistant_settings_model')}
                                value={
                                    provider !== undefined && known !== undefined
                                        ? modelLabel(known, provider.provider)
                                        : model
                                }
                                onPress={() => setChoosing(true)}
                            />
                        )}
                        {bot.model === null || bot.modelUsed === bot.model ? null : (
                            <Text
                                style={{ paddingHorizontal: 16, paddingVertical: 4, opacity: 0.7 }}>
                                {bot.modelUsed === null
                                    ? say('dot_model_missing_message')
                                    : say('dot_model_changed_message', {
                                          model: bot.model,
                                          used: bot.modelUsed ?? '',
                                      })}
                            </Text>
                        )}
                        <MenuRow
                            fill
                            label={say('dot_monthly_label')}
                            detail={formatList(locale, [
                                say(AMOUNTS[amount]),
                                ...(used === null
                                    ? []
                                    : [
                                          say('dot_monthly_used_note', {
                                              percent: percent(locale, used),
                                          }),
                                      ]),
                            ])}
                            disabled={pending}
                            groups={[
                                dotAmounts.map(({ key, tokens }) => ({
                                    id: key,
                                    label: say(AMOUNTS[key]),
                                    selected: key === amount,
                                    onPress: () => save({ monthlyTokens: tokens }),
                                })),
                            ]}
                        />
                        <SwitchRow
                            label={say('dot_learning_label')}
                            value={bot.learning}
                            disabled={pending}
                            onChange={learning => save({ learning })}
                        />
                    </GroupedSection>
                    <GroupedSection>
                        <SwitchRow
                            label={say('dot_quiet_label')}
                            hint={say('dot_quiet_note', { name: bot.name })}
                            value={quiet !== null}
                            disabled={pending}
                            onChange={on => save({ quiet: on ? { from: 1_260, to: 480 } : null })}
                        />
                        {quiet === null
                            ? null
                            : (['from', 'to'] as const).map(end => (
                                  <TimeRow
                                      key={end}
                                      inList
                                      label={
                                          end === 'from'
                                              ? say('dot_quiet_from_label')
                                              : say('dot_quiet_to_label')
                                      }
                                      hour={Math.floor(quiet[end] / 60)}
                                      minute={quiet[end] % 60}
                                      disabled={pending}
                                      onChange={(hour, minute) =>
                                          save({ quiet: { ...quiet, [end]: hour * 60 + minute } })
                                      }
                                  />
                              ))}
                    </GroupedSection>
                    <GroupedSection>
                        <SettingsRow
                            label={say('dot_export_button')}
                            showChevron={false}
                            onPress={() => void exportMemory()}
                        />
                        <SettingsRow
                            label={say('dot_forget_all_button')}
                            showChevron={false}
                            onPress={() =>
                                askBefore(
                                    {
                                        title: say('dot_forget_all_title', { name: bot.name }),
                                        detail: say('dot_forget_all_description'),
                                        yes: say('dot_forget_all_button'),
                                        no: t('common_cancel'),
                                    },
                                    () => void change('DELETE', '/memory')
                                )
                            }
                        />
                        <SettingsRow
                            label={say('dot_remove_button', { name: bot.name })}
                            destructive
                            showChevron={false}
                            onPress={() =>
                                askToRemove(app, bot, () => {
                                    // The conversation under this page is gone with it.
                                    if (router.canDismiss()) router.dismissTo('/(tabs)')
                                    else onClose()
                                })
                            }
                        />
                    </GroupedSection>
                </View>
            </Disclosure>
            <ModelPage
                visible={choosing}
                connections={connections}
                chosen={{
                    connectionId,
                    model,
                    reasoningLevel: bot.reasoningLevel as AssistantReasoningLevel | null,
                }}
                onClose={() => setChoosing(false)}
                onChoose={next =>
                    save({
                        connectionId: next.connectionId,
                        model: next.model,
                        reasoningLevel: null,
                    })
                }
                onChooseReasoning={reasoningLevel => save({ reasoningLevel })}
            />
        </>
    )
}
