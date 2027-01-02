import type { PostdotClient, Project } from '@postdot/client'
import * as Linking from 'expo-linking'
import * as Localization from 'expo-localization'
import { router } from 'expo-router'
import {
    createContext,
    useCallback,
    useContext,
    useEffect,
    useMemo,
    useRef,
    useState,
    type ReactNode,
} from 'react'
import { Appearance, AppState as NativeAppState, Platform, useColorScheme } from 'react-native'

import {
    createIdea,
    createMobileClient,
    isAuthenticationError,
    listProjects,
    listPublicationsPage,
    isUnanswered,
    signOut as signOutRequest,
    unwrap,
} from './api'
import { createCacheStore } from './cache-store'
import { accountOf, readConnection, type Connection } from './connection'
import { resolveProjectTimeZone } from './date-time'
import { formatLocaleNumber } from './dates'
import { isRtlLocale, resolveLocale, translate, type MessageKey, type MobileLocale } from './i18n'
import { createIdeaOutbox } from './idea-outbox'
import { createMessageDraftStore } from './message-draft'
import { planningView, type PlanningView } from './planning-view'
import { followProject } from './project-events'
import {
    clearPendingTarget,
    keepPushRegistered,
    erasePushDeviceAfterSessionExpiry,
    parsePushDeepLink,
    peekPendingTargetEntry,
    PENDING_TARGET_TTL_MS,
    removePushDeviceOnSignOut,
    resolvePendingTarget,
    storePendingTarget,
    syncPushRegistrationAfterSignIn,
    type PendingTargetEntry,
} from './push'
import {
    createNativePushTokenProvider,
    loadNativePushBridge,
    type NativePushBridge,
} from './push-native'
import { invalidateProjectQueries, queryCache, queryKeys } from './query-cache'
import { reachability } from './reachability'
import { SessionExpiryGate } from './session-expiry'
import {
    createShowcaseFetcher,
    SHOWCASE_ENABLED,
    showcaseData,
    showcaseServerUrl,
    showcaseUserLabel,
} from './showcase'
import { draftStorage, pushSecureStorage, tokenStorage } from './storage'
import { studioMessage, type StudioMessageKey, type StudioMessageParams } from './studio-messages'
import { darkTheme, lightTheme, type MobileTheme } from './theme'

export type ThemePreference = 'system' | 'light' | 'dark'

export type { Connection } from './connection'

const cacheStore = createCacheStore(queryCache, draftStorage)
const ideaOutbox = createIdeaOutbox(draftStorage)
/** Unsent words of bots and the Assistant, kept across a closed app. */
export const messageDraftStore = createMessageDraftStore(draftStorage)

interface AppState {
    readonly ready: boolean
    readonly connection: Connection | null
    readonly projectId: string | null
    readonly projects: readonly Project[]
    readonly projectTimeZone: string
    readonly client: PostdotClient | null
    readonly locale: MobileLocale
    /** True when the interface language reads right to left. */
    readonly rtl: boolean
    readonly preferredPlan: PlanningView
    rememberPlan(view: PlanningView): void
    readonly themePreference: ThemePreference
    readonly theme: MobileTheme
    readonly dark: boolean
    /** True after the server rejected the stored secret with a 401. */
    readonly sessionExpired: boolean
    /** The server address from the expired session, kept to prefill sign-in. */
    readonly expiredServerUrl: string | null
    /** The server last used, signed in or not: nobody types an address twice. */
    readonly knownServerUrl: string | null
    readonly rememberServer: (serverUrl: string) => void
    /** A deep-link publication waiting for the Queue to open it, or null. */
    readonly pendingPublication: {
        readonly projectId: string
        readonly publicationId: string
    } | null
    /** Calm one-line notice for a deep link that cannot open, or null. */
    readonly deepLinkNotice: MessageKey | null
    readonly clearPendingPublication: () => void
    /** Asks the Queue to open one publication, switching project first when needed. */
    readonly openPublication: (projectId: string, publicationId: string) => void
    readonly setDeepLinkNotice: (key: MessageKey | null) => void
    /** Validates an incoming link path/URL and keeps its target for sign-in. */
    readonly captureDeepLink: (url: string) => void
    t(key: MessageKey): string
    /** A message of Studio, in Studio's own words. */
    say(key: StudioMessageKey, params?: StudioMessageParams): string
    setLocale(locale: MobileLocale): void
    setThemePreference(preference: ThemePreference): void
    connect(connection: Connection, projectId: string): Promise<void>
    setProjectId(projectId: string): Promise<void>
    /** Reads the projects again after one of them changed. */
    renewProjects(): Promise<void>
    /** Keeps an idea on the phone until the server answers. */
    keepIdea(text: string, clientRequestId?: string): Promise<void>
    /** The ideas of this project still on the phone. */
    waitingIdeas(): Promise<readonly string[]>
    /** Signs out. The address of the server stays. */
    disconnect(): Promise<void>
    expireSession(): Promise<void>
    /**
     * Runs something after which the server closes this session and opens another one in its
     * place, such as a new password, and goes on with the cookie it answered.
     */
    renewSession(work: () => Promise<string | null>): Promise<void>
}

/** How long an answer to the session just replaced can still arrive. */
const RENEWAL_MS = 3_000

const AppContext = createContext<AppState | null>(null)

/**
 * Showcase builds (`EXPO_PUBLIC_SHOWCASE=1`) boot straight into a local
 * authenticated session backed by the fixture fetcher. The production
 * flow below is untouched and the flag is never set in release builds.
 */
const showcaseFetcher = SHOWCASE_ENABLED ? createShowcaseFetcher() : null
const showcaseConnection: Connection = {
    serverUrl: showcaseServerUrl,
    credentials: { kind: 'apiKey', token: 'showcase' },
    userLabel: showcaseUserLabel,
}

const keys = {
    connection: 'postdot.connection',
    projectId: 'postdot.projectId',
    server: 'postdot.server',
    locale: 'postdot.locale',
    theme: 'postdot.theme',
    plan: 'postdot.planning-view',
} as const

export function useApp(): AppState {
    const state = useContext(AppContext)
    if (state === null) throw new Error('useApp must run inside AppProvider')
    return state
}

export function AppProvider({ children }: { readonly children: ReactNode }) {
    const systemScheme = useColorScheme()
    const [ready, setReady] = useState(false)
    const [connection, setConnection] = useState<Connection | null>(null)
    const [projectId, setProjectIdState] = useState<string | null>(null)
    const [projects, setProjects] = useState<readonly Project[]>([])
    const [locale, setLocaleState] = useState<MobileLocale>(() =>
        resolveLocale(Localization.getLocales()[0]?.languageTag)
    )
    const [preferredPlan, setPreferredPlan] = useState<PlanningView>('week')
    const rememberPlan = useCallback((view: PlanningView) => {
        setPreferredPlan(view)
        void tokenStorage.setItem(keys.plan, view).catch(() => undefined)
    }, [])
    const [themePreference, setThemePreferenceState] = useState<ThemePreference>('system')
    const [sessionExpired, setSessionExpired] = useState(false)
    const [expiredServerUrl, setExpiredServerUrl] = useState<string | null>(null)
    const [knownServerUrl, setKnownServerUrl] = useState<string | null>(null)
    const rememberServer = useCallback((serverUrl: string) => {
        setKnownServerUrl(serverUrl)
        // Signing out leaves it: it is no secret, and the same person comes back to it.
        void tokenStorage.setItem(keys.server, serverUrl).catch(() => undefined)
    }, [])
    // Deep-link target captured from a push tap or an incoming link. It is
    // held in memory here and mirrored in secure storage, so it survives
    // the Connect flow and an app kill, and it expires 15 minutes after
    // the tap. Consumption happens only once the signed-in account's
    // project list is known.
    const [pendingTarget, setPendingTarget] = useState<PendingTargetEntry | null>(null)
    const [pendingPublication, setPendingPublication] = useState<{
        readonly projectId: string
        readonly publicationId: string
    } | null>(null)
    const postDeepLinkGenRef = useRef(0)
    const [deepLinkNotice, setDeepLinkNoticeState] = useState<MessageKey | null>(null)
    const [projectsReady, setProjectsReady] = useState(false)
    // The session ends once, even though a stale secret fails every screen
    // that reads at the same moment.
    const expiry = useRef(new SessionExpiryGate())
    // While the server replaces the session, what was asked with the old one may be refused.
    const renewing = useRef(false)
    const connectionRef = useRef<Connection | null>(null)
    useEffect(() => {
        connectionRef.current = connection
    }, [connection])
    const projectsRef = useRef<readonly Project[]>([])
    useEffect(() => {
        projectsRef.current = projects
    }, [projects])

    useEffect(() => {
        if (SHOWCASE_ENABLED) {
            setConnection(showcaseConnection)
            setProjectIdState(showcaseData.project.id)
            setProjects([showcaseData.project])
            setProjectsReady(true)
            setReady(true)
            return
        }
        let cancelled = false
        void (async () => {
            const [
                storedConnection,
                storedProjectId,
                storedLocale,
                storedTheme,
                storedServer,
                storedPlan,
            ] = await Promise.all([
                tokenStorage.getItem(keys.connection),
                tokenStorage.getItem(keys.projectId),
                tokenStorage.getItem(keys.locale),
                tokenStorage.getItem(keys.theme),
                tokenStorage.getItem(keys.server),
                tokenStorage.getItem(keys.plan).catch(() => null),
            ])
            if (cancelled) return
            setKnownServerUrl(storedServer)
            setPreferredPlan(planningView(undefined, storedPlan))
            if (storedLocale !== null) setLocaleState(resolveLocale(storedLocale))
            if (storedTheme === 'light' || storedTheme === 'dark' || storedTheme === 'system') {
                setThemePreferenceState(storedTheme)
            }
            if (storedProjectId !== null) setProjectIdState(storedProjectId)
            const { connection: restored, refusedUrl } = readConnection(storedConnection)
            if (restored !== null) {
                // The app opens on what it last showed. The server is asked right behind, and
                // only its refusal ends the session: no answer at all is a phone in a tunnel.
                await cacheStore.start(accountOf(restored))
                if (cancelled) return
                setProjects(queryCache.peek<readonly Project[]>(queryKeys.projects()) ?? [])
                setConnection(restored)
                // Signed in before the address was kept apart.
                if (storedServer === null) rememberServer(restored.serverUrl)
            } else if (storedConnection !== null) {
                await Promise.all([
                    tokenStorage.removeItem(keys.connection),
                    tokenStorage.removeItem(keys.projectId),
                ])
                if (cancelled) return
                setProjectIdState(null)
                if (refusedUrl !== null) {
                    setSessionExpired(true)
                    setExpiredServerUrl(refusedUrl)
                }
            }
            if (!cancelled) setReady(true)
        })()
        return () => {
            cancelled = true
        }
    }, [rememberServer])

    const dark = themePreference === 'system' ? systemScheme === 'dark' : themePreference === 'dark'
    // The system scheme can still be unknown on the first frame. Holding
    // `ready` until it resolves keeps every themed surface, the floating
    // compose button included, on the scheme the device actually reports
    // instead of flipping colours between launches.
    const schemeSettled = themePreference !== 'system' || systemScheme !== null
    const theme = dark ? darkTheme : lightTheme
    // What the phone draws itself follows the app: its buttons under the page, the keyboard.
    useEffect(() => {
        if (Platform.OS === 'web') return
        Appearance.setColorScheme(themePreference === 'system' ? 'unspecified' : themePreference)
    }, [themePreference])

    const client = useMemo(
        () =>
            connection === null
                ? null
                : showcaseFetcher !== null
                  ? createMobileClient(
                        connection.serverUrl,
                        connection.credentials,
                        showcaseFetcher
                    )
                  : createMobileClient(connection.serverUrl, connection.credentials),
        [connection]
    )

    /**
     * A 401 ends the session locally and returns the person to Connect. The
     * gate makes several screens failing at once produce one teardown, and it
     * keeps its identity stable so a screen whose error is unchanged does not
     * ask again.
     */
    const pushBridge: NativePushBridge | null = useMemo(() => loadNativePushBridge(), [])

    const expireSession = useCallback(async () => {
        if (renewing.current) return
        await expiry.current.end(async () => {
            const serverUrl = connectionRef.current?.serverUrl ?? null
            // Forced expiry: erase push keys now and queue the server
            // deregistration for the next successful connection.
            await erasePushDeviceAfterSessionExpiry({
                storage: pushSecureStorage,
                bridge: pushBridge,
            })
            queryCache.clear()
            await cacheStore.erase()
            setConnection(null)
            setProjectIdState(null)
            setProjects([])
            setSessionExpired(true)
            setExpiredServerUrl(serverUrl)
            await Promise.all([
                tokenStorage.removeItem(keys.connection),
                tokenStorage.removeItem(keys.projectId),
            ])
        })
    }, [pushBridge])

    const renewSession = useCallback(async (work: () => Promise<string | null>) => {
        renewing.current = true
        try {
            const cookie = await work()
            const current = connectionRef.current
            if (cookie === null || current?.credentials.kind !== 'cookie') return
            const next: Connection = { ...current, credentials: { kind: 'cookie', cookie } }
            connectionRef.current = next
            setConnection(next)
            await tokenStorage.setItem(keys.connection, JSON.stringify(next))
        } finally {
            setTimeout(() => {
                renewing.current = false
            }, RENEWAL_MS)
        }
    }, [])

    // Push registration (ADR-115): a no-op until the build is provisioned
    // with Firebase/APNs (`EXPO_PUBLIC_PUSH_ENABLED=true` plus the native
    // PostdotPush module), and never allowed to break sign-in. Native token
    // refresh (FCM onNewToken / APNs registration) only stores the token;
    // this sync — on sign-in and on every foreground — registers it.
    useEffect(() => {
        if (client === null || showcaseFetcher !== null) return
        return keepPushRegistered({
            ask: async () => pushBridge?.requestPushRegistration?.(),
            register: () =>
                syncPushRegistrationAfterSignIn({
                    storage: pushSecureStorage,
                    bridge: pushBridge,
                    getToken: createNativePushTokenProvider(
                        pushBridge,
                        Platform.OS === 'ios' ? 'ios' : 'android'
                    ),
                    register: async input =>
                        unwrap(await client.api.user['push-devices'].post(input)),
                }),
            onForeground: listener => {
                const subscription = NativeAppState.addEventListener('change', state => {
                    if (state === 'active') listener()
                })
                return () => subscription.remove()
            },
        })
    }, [client, showcaseFetcher, pushBridge])

    useEffect(() => {
        if (client === null) {
            setProjects([])
            setProjectsReady(false)
            return
        }
        let cancelled = false
        void (async () => {
            try {
                const loaded = await listProjects(client)
                if (!cancelled) {
                    queryCache.set(queryKeys.projects(), loaded)
                    setProjects(loaded)
                    setProjectsReady(true)
                }
            } catch (caught) {
                if (!cancelled && isAuthenticationError(caught)) {
                    await expireSession()
                } else if (!cancelled && projectsRef.current.length > 0) {
                    // A failed refresh keeps the last known list usable for
                    // deep-link decisions; with none known, the target
                    // waits in storage for the next successful load.
                    setProjectsReady(true)
                }
                // Otherwise the picker falls back to the stored project id.
            }
        })()
        return () => {
            cancelled = true
        }
    }, [client, expireSession])

    const renewProjects = useCallback(async () => {
        if (client === null) return
        const loaded = await listProjects(client)
        queryCache.set(queryKeys.projects(), loaded)
        setProjects(loaded)
    }, [client])

    // In front, the app hears about changes made elsewhere. Behind, it holds no connection, and
    // what it missed is asked again when it comes back.
    useEffect(() => {
        if (connection === null || projectId === null || SHOWCASE_ENABLED) return
        let stop: (() => void) | null = null
        const follow = () => {
            stop ??= followProject({
                ...connection,
                projectId,
                onStale: ends => {
                    for (const end of ends) {
                        queryCache.invalidate(`${queryKeys.project(projectId)}${end}`)
                    }
                },
            })
        }
        const subscription = NativeAppState.addEventListener('change', state => {
            if (state === 'active') {
                if (stop === null) invalidateProjectQueries(projectId)
                follow()
            } else if (state === 'background') {
                stop?.()
                stop = null
                void cacheStore.flush()
            }
        })
        follow()
        return () => {
            subscription.remove()
            stop?.()
        }
    }, [connection, projectId])

    // Ideas written without a network leave when there is one again.
    useEffect(() => {
        if (client === null || connection === null || SHOWCASE_ENABLED) return
        const send = () => {
            if (reachability.isUnreachable()) return
            void ideaOutbox.flush(accountOf(connection), async idea => {
                try {
                    await createIdea(client, idea.projectId, idea.text, idea.clientRequestId)
                    invalidateProjectQueries(idea.projectId)
                    return true
                } catch (caught) {
                    if (isUnanswered(caught)) throw caught
                    return false
                }
            })
        }
        send()
        return reachability.subscribe(send)
    }, [client, connection])

    const keepIdea = useCallback(
        async (text: string, clientRequestId?: string) => {
            if (connection === null || projectId === null) return
            await ideaOutbox.keep({
                account: accountOf(connection),
                projectId,
                text,
                ...(clientRequestId === undefined ? {} : { clientRequestId }),
            })
        },
        [connection, projectId]
    )

    const waitingIdeas = useCallback(
        async () =>
            connection === null || projectId === null
                ? []
                : ideaOutbox.waiting(accountOf(connection), projectId),
        [connection, projectId]
    )

    const projectTimeZone = resolveProjectTimeZone(
        projects.find(project => project.id === projectId)?.timeZone
    )

    // Incoming links: a push tap (the native handler converts the web URL
    // to the app scheme), a `postdot://` link and any universal link are
    // validated strictly — an unknown route or a malformed id is ignored
    // and the default screen opens instead. An actionable target is kept
    // in secure storage so it survives Connect and an app kill until
    // sign-in consumes it. Warm-start links arrive through the router's
    // catch-all route (`[...deepLink]`), which calls `captureDeepLink`;
    // only the cold-start URL is read here, because the router also
    // matches it and capturing twice stores the same target once over.
    const captureDeepLink = useCallback((url: string) => {
        const route = parsePushDeepLink(url)
        if (route === null || route.name === 'queue') return
        const now = Date.now()
        setPendingTarget({ v: 1, route, expiresAt: now + PENDING_TARGET_TTL_MS })
        void storePendingTarget(tokenStorage, route, now).catch(() => undefined)
    }, [])

    useEffect(() => {
        void peekPendingTargetEntry(tokenStorage)
            .then(entry => {
                if (entry !== null) setPendingTarget(entry)
            })
            .catch(() => undefined)
        let cancelled = false
        void Linking.getInitialURL()
            .then(url => {
                if (!cancelled && url !== null) captureDeepLink(url)
            })
            .catch(() => undefined)
        return () => {
            cancelled = true
        }
    }, [captureDeepLink])

    const setLocale = useCallback((next: MobileLocale) => {
        setLocaleState(next)
        void tokenStorage.setItem(keys.locale, next)
    }, [])

    const setThemePreference = useCallback((next: ThemePreference) => {
        setThemePreferenceState(next)
        void tokenStorage.setItem(keys.theme, next)
    }, [])

    const connect = useCallback(async (next: Connection, nextProjectId: string) => {
        queryCache.clear()
        await cacheStore.start(accountOf(next))
        // A new sign-in is a new session: the next 401 ends it in turn.
        expiry.current.reset()
        setConnection(next)
        setProjectIdState(nextProjectId)
        setSessionExpired(false)
        setExpiredServerUrl(null)
        await Promise.all([
            tokenStorage.setItem(keys.connection, JSON.stringify(next)),
            tokenStorage.setItem(keys.projectId, nextProjectId),
        ])
    }, [])

    const setProjectId = useCallback(async (next: string) => {
        // Every answer is kept under its project, so coming back to one paints at once.
        setProjectIdState(next)
        await tokenStorage.setItem(keys.projectId, next)
    }, [])

    const disconnect = useCallback(async () => {
        const current = connection
        // Push sign-out cleanup (ADR-115 review Medium 6): delete this
        // device on the server and erase its keys before the session goes.
        if (current !== null && !SHOWCASE_ENABLED && client !== null) {
            await removePushDeviceOnSignOut({
                storage: pushSecureStorage,
                bridge: pushBridge,
                remove: async deviceId =>
                    unwrap(await client.api.user['push-devices']({ deviceId }).delete()),
            })
        }
        queryCache.clear()
        await cacheStore.erase()
        // Unsent words go with the account they were typed for. A forced
        // expiry keeps them (expireSession above does not erase), because
        // the same person signs back in to finish them.
        if (current !== null) await messageDraftStore.eraseAccount(accountOf(current))
        expiry.current.reset()
        setConnection(null)
        setProjectIdState(null)
        setProjects([])
        setSessionExpired(false)
        setExpiredServerUrl(null)
        // An explicit sign-out drops any captured deep-link target: it was
        // addressed to the account leaving this device. (A forced expiry
        // keeps it, so signing back in still opens the publication.)
        setPendingTarget(null)
        postDeepLinkGenRef.current += 1
        setPendingPublication(null)
        setDeepLinkNoticeState(null)
        await Promise.all([
            tokenStorage.removeItem(keys.connection),
            tokenStorage.removeItem(keys.projectId),
            clearPendingTarget(tokenStorage),
        ])
        if (current !== null && !SHOWCASE_ENABLED) {
            await signOutRequest(current.serverUrl, current.credentials)
        }
    }, [connection, client, pushBridge])

    const clearPendingPublication = useCallback(() => {
        postDeepLinkGenRef.current += 1
        setPendingPublication(null)
    }, [])

    const openPublication = useCallback(
        (nextProjectId: string, publicationId: string) => {
            if (nextProjectId !== projectId) void setProjectId(nextProjectId)
            setPendingPublication({ projectId: nextProjectId, publicationId })
        },
        [projectId, setProjectId]
    )

    const setDeepLinkNotice = useCallback((key: MessageKey | null) => {
        setDeepLinkNoticeState(key)
    }, [])

    // Consumes a captured target once sign-in state is known. An expired
    // target drops silently; a publication outside the signed-in
    // account's projects drops with a calm notice on the Queue; a visible
    // publication switches project if needed and asks the Queue to open
    // it. Either way the stored copy goes, so it opens exactly once.
    useEffect(() => {
        if (connection === null || !projectsReady || pendingTarget === null) return
        setPendingTarget(null)
        void clearPendingTarget(tokenStorage).catch(() => undefined)
        if (Date.now() >= pendingTarget.expiresAt) return
        const resolution = resolvePendingTarget(
            pendingTarget.route,
            new Set(projects.map(project => project.id))
        )
        if (resolution.status === 'none') return
        if (resolution.status === 'unavailable') {
            setDeepLinkNoticeState('deep_link_unavailable')
            return
        }
        const route = resolution.route
        if (route.name === 'publication') {
            postDeepLinkGenRef.current += 1
            if (route.projectId !== projectId) void setProjectId(route.projectId)
            setPendingPublication({
                projectId: route.projectId,
                publicationId: route.publicationId,
            })
        } else if (route.name === 'post') {
            if (route.projectId !== projectId) void setProjectId(route.projectId)
            if (client !== null) {
                const generation = ++postDeepLinkGenRef.current
                void listPublicationsPage(client, route.projectId, {
                    postId: route.postId,
                    limit: 1,
                    includeSummary: false,
                })
                    .then(result => {
                        if (postDeepLinkGenRef.current !== generation) return
                        const lead = result.publications[0]
                        if (lead !== undefined) {
                            setPendingPublication({
                                projectId: route.projectId,
                                publicationId: lead.id,
                            })
                        } else {
                            try {
                                router.push('/ideas')
                            } catch {
                                // Navigation is not mounted yet; the default screen is up.
                            }
                        }
                    })
                    .catch(() => {
                        if (postDeepLinkGenRef.current !== generation) return
                        setDeepLinkNoticeState('deep_link_unavailable')
                    })
            }
        } else if (route.name === 'channels') {
            postDeepLinkGenRef.current += 1
            if (route.projectId !== null && route.projectId !== projectId) {
                void setProjectId(route.projectId)
            }
            try {
                if (route.channelId !== null) {
                    router.push({
                        pathname: '/channels',
                        params: { connect: route.channelId },
                    })
                } else {
                    router.push('/channels')
                }
            } catch {
                // Navigation is not mounted yet; the default screen is up.
            }
        } else if (route.name === 'performance') {
            if (route.projectId !== projectId) void setProjectId(route.projectId)
            try {
                router.push('/performance')
            } catch {
                // Navigation is not mounted yet; the default screen is up.
            }
        } else if (route.name === 'bot' || route.name === 'notification-settings') {
            try {
                if (route.name === 'notification-settings') router.push('/notification-settings')
                else
                    // Never twice the same conversation, one over the other.
                    router.navigate({
                        pathname: '/bots/[botId]',
                        params: {
                            botId: route.botId,
                            ...(route.lineId === null ? {} : { line: String(route.lineId) }),
                        },
                    })
            } catch {
                // Navigation is not mounted yet; the default screen is up.
            }
        }
    }, [connection, projects, projectsReady, pendingTarget, projectId, setProjectId])

    const value = useMemo<AppState>(
        () => ({
            ready: ready && schemeSettled,
            connection,
            projectId,
            projects,
            projectTimeZone,
            client,
            locale,
            rtl: isRtlLocale(locale),
            themePreference,
            theme,
            dark,
            sessionExpired,
            expiredServerUrl,
            knownServerUrl,
            rememberServer,
            preferredPlan,
            rememberPlan,
            pendingPublication,
            deepLinkNotice,
            clearPendingPublication,
            openPublication,
            setDeepLinkNotice,
            captureDeepLink,
            t: (key: MessageKey) => translate(locale, key),
            say: (key, params = {}) =>
                studioMessage(locale, key, params, value => formatLocaleNumber(locale, value)),
            setLocale,
            setThemePreference,
            connect,
            setProjectId,
            renewProjects,
            keepIdea,
            waitingIdeas,
            disconnect,
            expireSession,
            renewSession,
        }),
        [
            client,
            connect,
            connection,
            dark,
            deepLinkNotice,
            disconnect,
            expireSession,
            renewSession,
            expiredServerUrl,
            knownServerUrl,
            rememberServer,
            preferredPlan,
            rememberPlan,
            renewProjects,
            keepIdea,
            waitingIdeas,
            locale,
            pendingPublication,
            projectId,
            projects,
            projectTimeZone,
            ready,
            schemeSettled,
            sessionExpired,
            setLocale,
            setThemePreference,
            theme,
            themePreference,
            clearPendingPublication,
            openPublication,
            setDeepLinkNotice,
            captureDeepLink,
        ]
    )

    return <AppContext.Provider value={value}>{children}</AppContext.Provider>
}
