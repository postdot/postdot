import { LegendList, type LegendListRef } from '@legendapp/list/react-native'
import { displayAssistantReferences, placesOf } from '@postdot/core'
import {
    shownLines,
    type Dot,
    type DotCardAnswer,
    type DotConversation,
} from '@postdot/core/bot-conversation'
import { useRouter } from 'expo-router'
import { useIsFocused } from 'expo-router/react-navigation'
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Pressable, Text, View } from 'react-native'
import { KeyboardAvoidingView } from 'react-native-keyboard-controller'
import { SafeAreaView } from 'react-native-safe-area-context'

import { Composer } from '../components/assistant/Composer'
import { Markdown } from '../components/assistant/Markdown'
import { useMessageDraft, type MessageParts } from '../components/assistant/use-message-draft'
import { ActionCard } from '../components/bots/ActionCard'
import { BotFace } from '../components/bots/BotFace'
import { BotGone } from '../components/bots/BotGone'
import { Quiet } from '../components/bots/BotPickers'
import { Aside, ConversationLine, HeldMessage, OwnWords } from '../components/bots/ConversationLine'
import { FindBar } from '../components/bots/FindBar'
import { FoundWords } from '../components/bots/FoundText'
import { VersionsLeftAnswers } from '../components/bots/PostVersionsBlock'
import { askToRemove } from '../components/bots/remove-bot'
import { useBotConversation } from '../components/bots/use-bot-conversation'
import {
    botOutbox,
    pushBridge,
    useBot,
    useBotProjects,
    useInFront,
    useUnreachable,
    useWaitingMessages,
} from '../components/bots/use-bots'
import { SolarIcon, type IconName } from '../components/Icon'
import { LoadError } from '../components/LoadError'
import { ActionButton } from '../components/primitives/ActionButton'
import { Menu } from '../components/primitives/Menu'
import { showToast } from '../components/Toast'
import { ErrorBanner, LoadingRow } from '../components/ui'
import { isAuthenticationError, isUnanswered, readInstallationAccess } from '../lib/api'
import { askBefore } from '../lib/ask'
import { chatFailure, readChatStatus } from '../lib/assistant-chat'
import {
    answerBotCard,
    blockOfLine,
    botRows,
    changeBot,
    markBotRead,
    writeToBot,
    type BotRow,
} from '../lib/bots'
import { accountOf } from '../lib/connection'
import { formatDateTime } from '../lib/dates'
import { formatList } from '../lib/list-format'
import { changeSource } from '../lib/project-sources'
import { queryCache, queryKeys } from '../lib/query-cache'
import { useApp } from '../lib/state'
import { contentTextStyle } from '../lib/text-direction'
import { circle, fontFor, RADIUS } from '../lib/theme'
import { useCachedQuery } from '../lib/use-query'

/** As wide as a line is comfortable to read, on a tablet or a phone held sideways. */
const COLUMN = { width: '100%', maxWidth: 720, alignSelf: 'center' } as const
const END: DotConversation = { lines: [], cards: new Map(), complete: false }

/** What was being written to each bot, and where the person was reading, while the app stays open. */
const drafts = new Map<string, MessageParts>()
const places = new Map<string, string>()

/** The conversation with a bot, which goes on for months in one place. */
export function BotScreen({
    botId,
    lineId,
    onClose,
}: {
    readonly botId: string
    /** The line a notification or a source leads to. */
    readonly lineId: number | null
    readonly onClose: () => void
}) {
    const { theme } = useApp()
    const { list, bot } = useBot(botId)
    if (bot === undefined) return <BotGone list={list} onClose={onClose} />
    return (
        <SafeAreaView
            style={{ flex: 1, backgroundColor: theme.background }}
            edges={['top', 'bottom', 'left', 'right']}>
            <Conversation
                key={bot.id}
                bot={bot}
                stopped={list.data?.stopped === true}
                target={lineId}
                onClose={onClose}
            />
        </SafeAreaView>
    )
}

function HeaderKey({
    icon,
    label,
    mirrored = false,
    marked = false,
    onPress,
}: {
    readonly icon: IconName
    readonly label: string
    readonly mirrored?: boolean
    readonly marked?: boolean
    readonly onPress: () => void
}) {
    const { theme } = useApp()
    return (
        <Pressable
            accessibilityRole="button"
            accessibilityLabel={label}
            onPress={onPress}
            style={({ pressed }) => ({
                width: 48,
                height: 48,
                alignItems: 'center',
                justifyContent: 'center',
                borderRadius: RADIUS,
                opacity: pressed ? 0.6 : 1,
            })}>
            <SolarIcon name={icon} color={theme.ink} size={22} mirrored={mirrored} />
            {marked ? (
                <View
                    style={{
                        position: 'absolute',
                        top: 11,
                        end: 11,
                        width: 8,
                        height: 8,
                        borderRadius: circle(8),
                        backgroundColor: theme.highlight,
                    }}
                />
            ) : null}
        </Pressable>
    )
}

function Conversation({
    bot,
    stopped,
    target,
    onClose,
}: {
    readonly bot: Dot
    /** An administrator stopped what nobody started. */
    readonly stopped: boolean
    readonly target: number | null
    readonly onClose: () => void
}) {
    const app = useApp()
    const { say, t, theme, locale, rtl, connection, projectId, expireSession, openPublication } =
        app
    const router = useRouter()
    const inFront = useInFront()
    const reads = useIsFocused() && inFront
    const { lines, readOlder, readNewer, jumpTo, goNewest, live, connected } = useBotConversation(
        bot.id,
        inFront
    )
    const unreachable = useUnreachable()
    const projects = useBotProjects(bot)
    const status = useCachedQuery(queryKeys.chatStatus(), () => readChatStatus(connection!), {
        ttlMs: 60_000,
    })
    const access = useCachedQuery(connection === null ? null : queryKeys.access(), signal =>
        readInstallationAccess(connection!, signal)
    )
    const labs = access.data?.enabledLabsFeatures ?? []
    const watches = labs.includes('assistant-browser') && status.data?.browserEnabled === true
    const browsing = bot.browser.projectId !== null

    const known = lines.data
    const rows = useMemo(
        () => botRows(known ?? END, projects, locale, say),
        // `projects` is another array each time; what the rows read of it is this.
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [known, projects.map(({ id }) => id).join(), locale, say]
    )
    /** The versions nobody wrote after: once none suits, three answers wait at the end. */
    const lastVersions = placesOf(known?.lines ?? [], blockOfLine, known?.lines).last
    const last = known?.lines.at(-1)
    const running = live.running || bot.working !== null
    /** Nothing was said after the last line here. */
    const atNewest = known?.hasNewer !== true
    const [finding, setFinding] = useState(false)
    const [words, setWords] = useState('')
    /** Where the unread lines started when they came in; it stays while they are here. */
    const [unreadFrom] = useState(() => bot.unread?.lineId)

    useEffect(() => {
        if (isAuthenticationError(lines.error)) void expireSession()
    }, [lines.error, expireSession])

    // What is on the screen is read, and rings nowhere.
    const newest = last?.id
    const unread = bot.unread !== null
    useEffect(() => {
        if (!reads) return
        pushBridge?.readBot?.(bot.id)
        return () => pushBridge?.readBot?.(null)
    }, [reads, bot.id])
    useEffect(() => {
        if (!reads || !unread || newest === undefined || connection === null) return
        void markBotRead(connection, bot.id, newest).catch(() => undefined)
    }, [reads, unread, newest, connection, bot.id])

    const list = useRef<LegendListRef>(null)
    /** The newest line when they last touched the conversation: what grows since was opened by them. */
    const [touchedAt, setTouchedAt] = useState<number | null>(null)
    const touched = touchedAt !== null && touchedAt === (newest ?? 0)
    const [away, setAway] = useState(false)
    const [marked, setMarked] = useState<string | null>(null)
    const [gone, setGone] = useState(false)
    // Where the page opens: at the line that was asked for, where the person was, or at the end.
    const [begin] = useState(() =>
        target === null
            ? unreadFrom === undefined
                ? (places.get(bot.id) ?? null)
                : null
            : String(target)
    )
    // Under what they had read; nothing to tell apart when all of it is new.
    const unreadAt =
        unreadFrom === undefined || Number(rows[0]?.key ?? Infinity) >= unreadFrom
            ? -1
            : rows.findIndex(({ line }) => line.id >= unreadFrom && line.author !== 'person')
    const beginAt =
        begin === null
            ? target === null
                ? unreadAt
                : -1
            : rows.findIndex(({ key }) => key === begin)

    /** Goes to a line, reading the past until it is there; false when it no longer exists. */
    const goTo = useCallback(
        async (find: (conversation: DotConversation) => number | undefined) => {
            for (;;) {
                const now = queryCache.peek<DotConversation>(queryKeys.botLines(bot.id))
                if (now === undefined) return false
                const id = find(now)
                if (id !== undefined) {
                    // Once the page that holds it is drawn.
                    await new Promise(resolve => setTimeout(resolve, 60))
                    await list.current?.scrollToKey({ key: String(id), viewPosition: 0.3 })
                    setMarked(String(id))
                    return true
                }
                if (!(await readOlder())) return false
            }
        },
        [bot.id, readOlder]
    )
    /** Goes to a line directly, however far it is; false when it no longer exists. */
    const reach = useCallback(
        async (to: number | { readonly at: number }, mark = true) => {
            const now = queryCache.peek<DotConversation>(queryKeys.botLines(bot.id))
            const wanted = (line: { readonly id: number; readonly saidAt: number }) =>
                typeof to === 'number' ? line.id >= to : line.saidAt >= to.at
            const isHere =
                now !== undefined &&
                now.lines.some(wanted) &&
                (now.complete || !wanted(now.lines[0]!))
            const all = isHere ? now.lines : await jumpTo(to)
            if (all === null) return true
            const shown = shownLines(all)
            const near = shown.find(wanted) ?? shown.at(-1)
            if (near === undefined) return false
            // Once the page that holds it is drawn.
            await new Promise(resolve => setTimeout(resolve, isHere ? 60 : 120))
            await list.current?.scrollToKey({
                key: String(near.id),
                viewPosition: mark ? 0.3 : 0,
                animated: isHere,
            })
            if (mark) setMarked(String(near.id))
            return typeof to !== 'number' || all.some(({ id }) => id === to)
        },
        [bot.id, jumpTo]
    )
    /** The end of what was said, reading it again when they are on an old page. */
    const toNewest = useCallback(async () => {
        const now = queryCache.peek<DotConversation>(queryKeys.botLines(bot.id))
        if (now?.hasNewer === true) {
            if (!(await goNewest())) return
            await new Promise(resolve => setTimeout(resolve, 120))
            await list.current?.scrollToEnd({ animated: false })
        } else await list.current?.scrollToEnd({ animated: true })
    }, [bot.id, goNewest])
    useEffect(() => {
        if (marked === null) return
        const timer = setTimeout(() => setMarked(null), 2_600)
        return () => clearTimeout(timer)
    }, [marked])
    const loaded = rows.length > 0
    const { refresh } = lines
    useEffect(() => {
        if (target === null || !loaded) return
        let live = true
        void (async () => {
            const newest = queryCache
                .peek<DotConversation>(queryKeys.botLines(bot.id))
                ?.lines.at(-1)
            // It was said since this phone last read: what is new comes first.
            if ((newest?.id ?? 0) < target && !(await refresh())) return
            const found = await reach(target)
            if (live) setGone(!found)
        })()
        return () => {
            live = false
        }
    }, [target, loaded, reach, refresh, bot.id])

    // More was said than the page that was read: it opens where the new messages start.
    const resumed = useRef(target !== null || unreadFrom === undefined)
    useEffect(() => {
        if (resumed.current || !loaded || unreadFrom === undefined) return
        resumed.current = true
        const first = queryCache.peek<DotConversation>(queryKeys.botLines(bot.id))?.lines[0]?.id
        if ((first ?? 0) > unreadFrom) void reach(unreadFrom, false)
    }, [loaded, unreadFrom, reach, bot.id])

    const [problem, setProblem] = useState<string | null>(null)
    const fail = useCallback(
        (caught: unknown) => {
            if (isAuthenticationError(caught)) void expireSession()
            else showToast(say('dot_save_failed_label'))
        },
        [expireSession, say]
    )
    const change = (method: Parameters<typeof changeBot>[2], path: string) =>
        void changeBot(connection!, bot.id, method, path).catch(fail)

    // Pictures go where the person is, when the bot takes care of that project.
    const project = projects.find(({ id }) => id === projectId) ?? projects[0]
    const message = useMessageDraft({
        projectId: project?.id ?? null,
        transcription: status.data?.transcription,
        begin: drafts.get(bot.id),
        onProblem: setProblem,
        draftAccount: connection !== null ? accountOf(connection) : undefined,
        draftConversation: `bot:${bot.id}`,
    })
    const { parts, written } = message
    useEffect(() => {
        drafts.set(bot.id, parts)
    })
    const waiting = useWaitingMessages().filter(
        ({ account, botId }) =>
            botId === bot.id && connection !== null && account === accountOf(connection)
    )
    const [asked, setAsked] = useState<{ readonly text: string; readonly after: number } | null>(
        null
    )
    const [sending, setSending] = useState(false)
    const heard =
        asked !== null &&
        known !== undefined &&
        known.lines.some(({ id, author }) => id > asked.after && author === 'person')
    /** Says something for them, from a button that holds the whole answer. */
    async function answerWith(text: string) {
        if (connection === null || sending) return
        setProblem(null)
        setSending(true)
        setAsked({ text, after: last?.id ?? 0 })
        void toNewest()
        try {
            await writeToBot(connection, bot.id, { text, language: locale })
            await lines.refresh()
        } catch (caught) {
            setAsked(null)
            if (isAuthenticationError(caught)) void expireSession()
            else setProblem(say('assistant_send_failed'))
        } finally {
            setSending(false)
        }
    }

    async function send() {
        if (connection === null || sending || written === '') return
        const after = last?.id ?? 0
        const text = written
        setProblem(null)
        setSending(true)
        setAsked({ text, after })
        void toNewest()
        try {
            await writeToBot(connection, bot.id, { text, language: locale })
            message.clear()
            await lines.refresh()
        } catch (caught) {
            setAsked(null)
            if (isAuthenticationError(caught)) void expireSession()
            else if (isUnanswered(caught)) {
                // Nobody answered: it waits on the phone, and leaves when somebody does.
                message.clear()
                await botOutbox.keep({
                    id: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
                    account: accountOf(connection),
                    botId: bot.id,
                    text,
                    language: locale,
                    at: Date.now(),
                    after,
                })
            } else setProblem(say(chatFailure(caught)))
        } finally {
            setSending(false)
        }
    }

    const erase = useCallback(
        (id: number) =>
            askBefore(
                {
                    title: say('dot_erase_title'),
                    detail: say('dot_erase_description', { name: bot.name }),
                    yes: say('common_clear'),
                    no: t('common_cancel'),
                },
                () => {
                    const key = queryKeys.botLines(bot.id)
                    const now = queryCache.peek<DotConversation>(key)
                    void changeBot(connection!, bot.id, 'DELETE', `/lines/${id}`)
                        .then(() => {
                            if (now === undefined) return
                            const left = now.lines.filter(line => line.id !== id)
                            queryCache.set(key, { ...now, lines: left })
                        })
                        .catch(fail)
                }
            ),
        [bot.id, bot.name, connection, fail, say, t]
    )

    const openBrowser = () =>
        router.push({
            pathname: '/assistant/browser',
            params: {
                session: bot.browser.session,
                ...(bot.browser.projectId === null ? {} : { project: bot.browser.projectId }),
            },
        })
    const about = (section?: string) =>
        router.push({
            pathname: '/bots/[botId]/about',
            params: { botId: bot.id, ...(section === undefined ? {} : { section }) },
        })

    const cardOf = ({ card, projectName }: BotRow) =>
        card === null ? null : (
            <View style={{ maxWidth: 520 }}>
                <ActionCard
                    card={card}
                    bot={bot}
                    projectName={projectName}
                    onAnswer={async (value: DotCardAnswer) => {
                        await answerBotCard(connection!, bot.id, card.id, value)
                        await lines.refresh()
                        if (card.tool === 'create_project')
                            await app.renewProjects().catch(() => undefined)
                    }}
                    onMore={
                        running || sending
                            ? undefined
                            : () => void answerWith(say('versions_more_message'))
                    }
                    onTakeBack={async () => {
                        const draft = (await changeBot(
                            connection!,
                            bot.id,
                            'POST',
                            `/cards/${encodeURIComponent(card.id)}/restore`
                        )) as { readonly projectId: string; readonly publicationId: string }
                        openPublication(draft.projectId, draft.publicationId)
                    }}
                    onOurs={async sourceId => {
                        await changeSource(
                            connection!,
                            card.projectId,
                            'PUT',
                            `/${encodeURIComponent(sourceId)}/ours`,
                            { ours: true }
                        )
                        await lines.refresh()
                    }}
                    onSeePage={watches ? openBrowser : undefined}
                />
            </View>
        )

    const cards = rows.filter(({ card }) => card?.state === 'waiting')
    // Far above, or on a page that was not read: the way to it stands over the field.
    const buried =
        bot.waitingCards > 0 &&
        (cards.length === 0 || rows.indexOf(cards.at(-1)!) < rows.length - 6)
    const names = projects.map(({ name }) => name)
    const working = browsing
        ? say('dot_browsing_label', { name: bot.name })
        : live.searching && names.length > 0
          ? say('source_searching_label', { project: formatList(locale, names) })
          : bot.working?.kind === 'first'
            ? bot.projects === 'all' || names.length !== 1
                ? say('dot_reading_all_label', { name: bot.name })
                : say('dot_reading_label', { name: bot.name, project: names[0]! })
            : bot.working?.kind === 'wake' || bot.working?.kind === 'event'
              ? say('dot_working_alone_label', { name: bot.name })
              : say('dot_working_label', { name: bot.name })
    const seen =
        atNewest &&
        !running &&
        last?.author === 'person' &&
        last.kind === 'said' &&
        bot.seenLineId >= last.id
    const subtitle =
        bot.state === 'paused'
            ? say('dot_state_paused_label')
            : bot.projects === 'all'
              ? say('dot_projects_all_label')
              : formatList(locale, names)

    const footer = (
        <View
            style={{
                ...COLUMN,
                gap: 14,
                paddingHorizontal: 16,
                paddingTop: 7, // The way back to a card floats over the end: it covers no line.
                paddingBottom: buried ? 68 : 20,
            }}>
            {lastVersions === null || running || !atNewest || (asked !== null && !heard) ? null : (
                <VersionsLeftAnswers
                    projectId={lastVersions.projectId}
                    versionsId={lastVersions.versionsId}
                    moved={known?.lines}
                    disabled={sending}
                    onAnswer={text => void answerWith(text)}
                />
            )}
            {asked !== null && !heard ? (
                <View style={{ alignSelf: 'flex-end', maxWidth: '86%' }}>
                    <OwnWords message={asked.text} />
                </View>
            ) : null}
            {waiting.map(({ id, text, at, refused }) => (
                <View
                    key={id}
                    style={{
                        alignSelf: 'flex-end',
                        alignItems: 'flex-end',
                        gap: 6,
                        maxWidth: '86%',
                    }}>
                    <HeldMessage
                        label={say('dot_message_menu_label')}
                        time={formatDateTime(locale, at)}
                        text={displayAssistantReferences(text)}
                        more={{
                            id: 'drop',
                            icon: 'trash',
                            destructive: true,
                            label: say('common_clear'),
                            onPress: () => void botOutbox.drop(id),
                        }}>
                        <View style={{ opacity: 0.6 }}>
                            <OwnWords message={text} />
                        </View>
                    </HeldMessage>
                    <Aside icon={refused === true ? 'alert' : 'clock'}>
                        {refused === true
                            ? say('assistant_send_failed')
                            : t('bot_message_kept_offline')}
                    </Aside>
                </View>
            ))}
            {live.partial === '' || !atNewest ? null : (
                <Markdown text={displayAssistantReferences(live.partial)} selectable={false} />
            )}
            {running && live.partial === '' && loaded ? (
                <View
                    accessibilityLiveRegion="polite"
                    style={{
                        flexDirection: 'row',
                        flexWrap: 'wrap',
                        alignItems: 'center',
                        gap: 8,
                    }}>
                    <BotFace bot={bot} size={22} working />
                    <Text
                        style={{
                            flexShrink: 1,
                            color: theme.muted,
                            fontFamily: fontFor(400, locale),
                            fontSize: 13,
                            lineHeight: 19,
                        }}>
                        {working}
                    </Text>
                    {browsing && watches ? (
                        <ActionButton
                            variant="secondary"
                            fontSize={14}
                            label={say('browser_show')}
                            onPress={openBrowser}
                        />
                    ) : null}
                </View>
            ) : null}
            {seen && !last.kept && waiting.length === 0 ? (
                <View
                    style={{
                        alignSelf: 'flex-end',
                        flexDirection: 'row',
                        alignItems: 'center',
                        gap: 6,
                        marginTop: -8,
                    }}>
                    <BotFace bot={bot} size={16} />
                    <Quiet>{say('dot_seen_label', { name: bot.name })}</Quiet>
                </View>
            ) : null}
            {atNewest && last?.notice === 'failed' && !running && last.text !== '' ? (
                <ActionButton
                    variant="secondary"
                    label={say('common_retry')}
                    style={{ alignSelf: 'flex-start' }}
                    onPress={() => change('POST', '/retry')}
                />
            ) : null}
        </View>
    )

    const header = (
        <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 4 }}>
            <HeaderKey
                icon="arrowLeft"
                mirrored={rtl}
                label={t('common_close')}
                onPress={onClose}
            />
            <Pressable
                accessibilityRole="button"
                accessibilityLabel={`${say('dot_page_label', { name: bot.name })}, ${subtitle}`}
                onPress={() => about()}
                style={({ pressed }) => ({
                    flex: 1,
                    minHeight: 56,
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 10,
                    opacity: pressed ? 0.6 : 1,
                })}>
                <BotFace bot={bot} size={32} working={running} />
                <View style={{ flex: 1 }}>
                    <Text
                        numberOfLines={1}
                        style={{
                            alignSelf: 'flex-start',
                            color: theme.ink,
                            fontFamily: fontFor(600, locale),
                            fontSize: 16,
                            lineHeight: 22,
                            ...contentTextStyle(bot.name),
                        }}>
                        {bot.name}
                    </Text>
                    <Text
                        numberOfLines={1}
                        style={{
                            alignSelf: 'flex-start',
                            color: theme.muted,
                            fontFamily: fontFor(400, locale),
                            fontSize: 12,
                            lineHeight: 17,
                            ...contentTextStyle(subtitle),
                        }}>
                        {subtitle}
                    </Text>
                </View>
            </Pressable>
            <HeaderKey
                icon="magnifier"
                label={say('dot_find_label')}
                onPress={() => setFinding(true)}
            />
            {watches ? (
                <HeaderKey
                    icon="globe"
                    label={say('assistant_browser_title')}
                    marked={browsing}
                    onPress={openBrowser}
                />
            ) : null}
            <Menu
                label={say('dot_menu_label', { name: bot.name })}
                style={{
                    width: 48,
                    height: 48,
                    alignItems: 'center',
                    justifyContent: 'center',
                }}
                groups={[
                    [
                        {
                            id: 'about',
                            icon: 'bot',
                            label: say('dot_page_label', { name: bot.name }),
                            onPress: () => about(),
                        },
                        {
                            id: 'pause',
                            icon: bot.state === 'paused' ? 'restart' : 'clock',
                            label:
                                bot.state === 'paused'
                                    ? say('dot_resume_button')
                                    : say('dot_pause_button'),
                            onPress: () =>
                                change('POST', bot.state === 'paused' ? '/resume' : '/pause'),
                        },
                    ],
                    [
                        {
                            id: 'remove',
                            icon: 'trash',
                            destructive: true,
                            label: say('dot_remove_button', { name: bot.name }),
                            onPress: () => askToRemove(app, bot, onClose),
                        },
                    ],
                ]}>
                <SolarIcon name="dots" color={theme.ink} size={22} />
            </Menu>
        </View>
    )

    return (
        <FoundWords value={words}>
            {finding ? (
                <FindBar
                    botId={bot.id}
                    since={bot.createdAt}
                    readingAt={() => {
                        const first = rows[list.current?.getState().start ?? -1]
                        return first?.line.saidAt ?? last?.saidAt ?? Date.now()
                    }}
                    onWords={setWords}
                    onGo={line => void reach(line)}
                    onDay={at => void reach({ at }, false)}
                    onClose={() => {
                        setFinding(false)
                        setWords('')
                    }}
                />
            ) : (
                header
            )}

            <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding">
                <View style={{ flex: 1 }} onTouchStart={() => setTouchedAt(newest ?? 0)}>
                    {loaded ? (
                        <LegendList
                            ref={list}
                            data={rows}
                            keyExtractor={({ key }) => key}
                            getItemType={({ line }) => (line.block ? line.block.kind : line.kind)}
                            renderItem={({ item }) => (
                                <View style={{ ...COLUMN, paddingHorizontal: 16 }}>
                                    <ConversationLine
                                        row={item}
                                        bot={bot}
                                        marked={marked === item.key}
                                        unread={item === rows[unreadAt]}
                                        card={cardOf(item)}
                                        onErase={erase}
                                    />
                                </View>
                            )}
                            extraData={`${marked} ${unreadAt} ${words}`}
                            estimatedItemSize={96}
                            {...(beginAt < 0
                                ? { initialScrollAtEnd: true }
                                : {
                                      initialScrollIndex: {
                                          index: beginAt,
                                          viewPosition: target === null ? 0 : 0.3,
                                      },
                                  })}
                            recycleItems={false}
                            alignItemsAtEnd
                            // What arrives is followed; what they open under their finger stays there.
                            // On an old page, more lines under it are not followed.
                            maintainScrollAtEnd={
                                atNewest && {
                                    animated: false,
                                    on: {
                                        dataChange: true,
                                        footerLayout: !touched,
                                        itemLayout: !touched,
                                        layout: true,
                                    },
                                }
                            }
                            maintainVisibleContentPosition={{ data: true, size: !touched }}
                            onStartReached={() => void readOlder()}
                            onStartReachedThreshold={2}
                            onEndReached={() => void readNewer()}
                            onEndReachedThreshold={2}
                            scrollEventThrottle={48}
                            onScroll={() => {
                                const state = list.current?.getState()
                                if (state === undefined) return
                                const far = state.distanceFromEnd > 600
                                if (far !== away) setAway(far)
                                const first = rows[state.start]?.key
                                if (state.isAtEnd || first === undefined) places.delete(bot.id)
                                else places.set(bot.id, first)
                            }}
                            keyboardShouldPersistTaps="handled"
                            keyboardDismissMode="interactive"
                            ListHeaderComponent={
                                known?.complete === false && !unreachable ? (
                                    <View style={{ paddingVertical: 12, alignItems: 'center' }}>
                                        <LoadingRow label={t('common_loading')} />
                                    </View>
                                ) : null
                            }
                            ListFooterComponent={footer}
                        />
                    ) : known === undefined ? (
                        <View style={{ padding: 20 }}>
                            {lines.error === null ? (
                                <LoadingRow label={t('common_loading')} />
                            ) : (
                                <LoadError query={lines} />
                            )}
                        </View>
                    ) : (
                        <View style={{ flex: 1, justifyContent: 'center' }}>
                            {live.partial === '' ? (
                                <View
                                    accessibilityLiveRegion="polite"
                                    style={{ alignItems: 'center', gap: 20, padding: 24 }}>
                                    <BotFace bot={bot} size={96} working={running} />
                                    <Quiet>{running ? working : bot.name}</Quiet>
                                </View>
                            ) : null}
                            {footer}
                        </View>
                    )}
                    {loaded && (away || buried || !atNewest) ? (
                        <View
                            pointerEvents="box-none"
                            style={{
                                position: 'absolute',
                                bottom: 8,
                                start: 12,
                                end: 12,
                                flexDirection: 'row',
                                flexWrap: 'wrap',
                                justifyContent: 'center',
                                gap: 8,
                            }}>
                            {buried ? (
                                <ActionButton
                                    fontSize={14}
                                    label={say('dot_card_jump_button')}
                                    onPress={() =>
                                        void goTo(
                                            ({ lines: all, cards: every }) =>
                                                [...all]
                                                    .reverse()
                                                    .find(
                                                        ({ kind, cardId }) =>
                                                            kind === 'card' &&
                                                            cardId !== null &&
                                                            every.get(cardId)?.state === 'waiting'
                                                    )?.id
                                        )
                                    }
                                />
                            ) : null}
                            {away || !atNewest ? (
                                <ActionButton
                                    variant="secondary"
                                    fontSize={14}
                                    label={say('dot_newest_button')}
                                    onPress={() => void toNewest()}
                                />
                            ) : null}
                        </View>
                    ) : null}
                </View>

                <View style={COLUMN}>
                    <Notice
                        bot={bot}
                        stopped={stopped}
                        offline={unreachable || !connected}
                        closed={projects.length === 0 && bot.projects !== 'all'}
                        gone={gone}
                        onResume={() => change('POST', '/resume')}
                        onProjects={() => about('nav_projects')}
                    />
                    {problem === null ? null : (
                        <View style={{ paddingHorizontal: 12, paddingBottom: 8 }}>
                            <ErrorBanner message={problem} />
                        </View>
                    )}
                    {message.panel(labs.includes('assistant-media-generation'))}
                    <Composer
                        {...message.field}
                        placeholder={say('dot_write_label', { name: bot.name })}
                        // It may be written to while it works: the key stops it only when nothing is.
                        running={running && message.draft.trim() === '' && !sending}
                        sending={sending}
                        canSend={written !== '' && !message.uploading}
                        onSend={() => {
                            if (message.wasRead()) void send()
                        }}
                        onStop={() => change('POST', '/stop')}
                    />
                </View>
            </KeyboardAvoidingView>
            {message.sheet}
        </FoundWords>
    )
}

/** One line above the field when something keeps the bot from being itself, with what to do. */
function Notice({
    bot,
    stopped,
    offline,
    closed,
    gone,
    onResume,
    onProjects,
}: {
    readonly bot: Dot
    readonly stopped: boolean
    readonly offline: boolean
    readonly closed: boolean
    readonly gone: boolean
    readonly onResume: () => void
    readonly onProjects: () => void
}) {
    const { say } = useApp()
    const { name } = bot
    const key = (label: string, onPress: () => void) => (
        <ActionButton variant="secondary" fontSize={14} label={label} onPress={onPress} />
    )
    const notice: readonly [string, ReactNode?] | null = offline
        ? [say('dot_offline_message', { name })]
        : closed
          ? [say('dot_closed_message', { name }), key(say('dot_closed_button'), onProjects)]
          : bot.state === 'paused'
            ? [say('dot_paused_message', { name }), key(say('dot_resume_button'), onResume)]
            : gone
              ? [say('dot_gone_message')]
              : stopped
                ? [say('dot_stopped_message', { name })]
                : bot.learning && !bot.learns
                  ? [say('dot_memory_off_message', { name })]
                  : null
    if (notice === null) return null
    const [text, action] = notice
    return (
        <View
            accessibilityLiveRegion="polite"
            style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 12,
                paddingHorizontal: 14,
                paddingBottom: 8,
            }}>
            <View style={{ flex: 1 }}>
                <Quiet>{text}</Quiet>
            </View>
            {action}
        </View>
    )
}
