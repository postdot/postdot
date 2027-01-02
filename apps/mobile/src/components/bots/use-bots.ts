import type { Dot, DotList } from '@postdot/core/bot-conversation'
import { botFaceLooks } from '@postdot/core/bots'
import { File, Directory, Paths } from 'expo-file-system'
import { useEffect, useState, useSyncExternalStore } from 'react'
import { AppState, Platform } from 'react-native'

import { isAuthenticationError, isUnanswered } from '../../lib/api'
import { followBots } from '../../lib/assistant-stream'
import { arrivedLineId, createBotOutbox } from '../../lib/bot-outbox'
import { botPictureSource, listBots, readBotLinesAfter, writeToBot } from '../../lib/bots'
import { accountOf } from '../../lib/connection'
import { loadNativePushBridge } from '../../lib/push-native'
import { queryCache, queryKeys } from '../../lib/query-cache'
import { reachability } from '../../lib/reachability'
import { SHOWCASE_ENABLED } from '../../lib/showcase'
import { useApp } from '../../lib/state'
import { draftStorage } from '../../lib/storage'
import { useCachedQuery } from '../../lib/use-query'

/** What was written to a bot and did not leave yet. */
export const botOutbox = createBotOutbox(draftStorage)
export const useWaitingMessages = () =>
    useSyncExternalStore(botOutbox.subscribe, botOutbox.current, botOutbox.current)

export const useUnreachable = () =>
    useSyncExternalStore(
        reachability.subscribe,
        reachability.isUnreachable,
        reachability.isUnreachable
    )

/** The bots of the person. `data` is null where there are none to have: no part of the app shows them. */
export function useBots() {
    const { connection } = useApp()
    // An API key has no bots: they belong to an account.
    const reads = connection?.credentials.kind === 'cookie' && !SHOWCASE_ENABLED
    return useCachedQuery<DotList | null>(
        reads ? queryKeys.bots() : null,
        signal => listBots(connection!, signal),
        { ttlMs: 60_000 }
    )
}

export function useBot(botId: string) {
    const list = useBots()
    return { list, bot: list.data?.dots.find(({ id }) => id === botId) }
}

/** The projects a bot takes care of, among those the person can open. */
export function useBotProjects(bot: Dot | undefined) {
    const { projects } = useApp()
    if (bot === undefined) return []
    return bot.projects === 'all'
        ? projects
        : projects.filter(({ id }) => bot.projects.includes(id))
}

/** Whether the app is in front: behind, it holds no connection and nothing is being read. */
export function useInFront(): boolean {
    const [front, setFront] = useState(AppState.currentState !== 'background')
    useEffect(() => {
        const subscription = AppState.addEventListener('change', state => {
            if (state !== 'inactive') setFront(state === 'active')
        })
        return () => subscription.remove()
    }, [])
    return front
}

export const pushBridge = loadNativePushBridge()

/** The picture of a bot, where a notification finds it while the app sleeps. */
async function keepPictures(
    bots: readonly Dot[],
    sourceOf: (bot: Dot) => ReturnType<typeof botPictureSource>
) {
    if (Platform.OS !== 'android') return
    for (const bot of bots) {
        const source = sourceOf(bot)
        if (source === null) continue
        const folder = new Directory(Paths.document, 'bot-pictures')
        if (!folder.exists) folder.create()
        const file = new File(folder, `${bot.id}.webp`)
        const version = new File(folder, `${bot.id}.version`)
        if (file.exists && version.exists && (await version.text()) === bot.face) continue
        await File.downloadFileAsync(source.uri, file, {
            headers: source.headers,
            idempotent: true,
        })
        version.write(bot.face)
    }
}

/**
 * Keeps the bots up to date wherever the person is: what they say, what was written to them
 * without a network, and what a notification needs to know them by.
 */
export function BotsLive() {
    const { connection, expireSession, projects } = useApp()
    const { data, error } = useBots()
    const front = useInFront()
    const has = data != null
    useEffect(() => {
        if (isAuthenticationError(error)) void expireSession()
    }, [error, expireSession])
    useEffect(() => {
        if (connection === null || !has || !front) return
        const again = () => queryCache.invalidate(queryKeys.bots())
        // A bot finishing elsewhere may have changed a project's sources.
        const refreshSources = () => {
            const dots = queryCache.peek<DotList>(queryKeys.bots())?.dots ?? []
            const ids = new Set<string>()
            for (const dot of dots) {
                if (dot.projects === 'all') for (const project of projects) ids.add(project.id)
                else for (const projectId of dot.projects) ids.add(projectId)
            }
            for (const projectId of ids) {
                queryCache.invalidate(queryKeys.projectSources(projectId))
                queryCache.invalidate(queryKeys.projectServices(projectId))
            }
        }
        return followBots(connection, null, {
            onOpen: again,
            onEvent: event => {
                if (event !== 'dots') return
                again()
                refreshSources()
            },
        })
    }, [connection, has, front, projects])

    useEffect(() => {
        if (connection === null || !has) return
        const send = () => {
            if (reachability.isUnreachable()) return
            void botOutbox.flush(accountOf(connection), async message => {
                const { botId, text, language } = message
                try {
                    const { lines } = await readBotLinesAfter(connection, botId, message.after)
                    const found = arrivedLineId(message, lines)
                    if (found !== null) {
                        queryCache.invalidate(queryKeys.bot(botId))
                        return { taken: true, lineId: found }
                    }
                    const written = await writeToBot(connection, botId, { text, language })
                    if (typeof written.lineId !== 'number') {
                        throw new Error('Bot message was not stored')
                    }
                    queryCache.invalidate(queryKeys.bot(botId))
                    return { taken: true, lineId: written.lineId }
                } catch (caught) {
                    if (isUnanswered(caught)) return { taken: false }
                    throw caught
                }
            })
        }
        send()
        return reachability.subscribe(send)
    }, [connection, has, front])

    const bots = data?.dots
    // Only another bot or another face changes what a notification draws.
    const faces = bots?.map(({ id, face }) => `${id} ${face}`).join('\n')
    useEffect(() => {
        if (bots === undefined || connection === null) return
        void pushBridge
            ?.keepBots?.(
                JSON.stringify(botFaceLooks),
                bots.map(({ id }) => id)
            )
            .then(() => keepPictures(bots, bot => botPictureSource(connection, bot)))
            .catch(() => undefined)
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [faces, connection])
    return null
}
