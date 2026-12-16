import type { PostdotClient, Project } from '@postdot/client'
import * as Localization from 'expo-localization'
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
import { AppState as NativeAppState, Platform, useColorScheme } from 'react-native'

import {
    createMobileClient,
    fetchSessionUser,
    isAuthenticationError,
    listProjects,
    signOut as signOutRequest,
    unwrap,
    validateApiKey,
    type MobileCredentials,
} from './api'
import { resolveProjectTimeZone } from './date-time'
import { isRtlLocale, resolveLocale, translate, type MessageKey, type MobileLocale } from './i18n'
import {
    erasePushDeviceAfterSessionExpiry,
    removePushDeviceOnSignOut,
    syncPushRegistrationAfterSignIn,
} from './push'
import {
    createNativePushTokenProvider,
    loadNativePushBridge,
    type NativePushBridge,
} from './push-native'
import { queryCache } from './query-cache'
import { normalizeServerUrl } from './server-url'
import { SessionExpiryGate } from './session-expiry'
import {
    createShowcaseFetcher,
    SHOWCASE_ENABLED,
    showcaseData,
    showcaseServerUrl,
    showcaseUserLabel,
} from './showcase'
import { pushSecureStorage, tokenStorage } from './storage'
import { darkTheme, lightTheme, type MobileTheme } from './theme'

export type ThemePreference = 'system' | 'light' | 'dark'

export interface Connection {
    readonly serverUrl: string
    readonly credentials: MobileCredentials
    readonly userLabel: string
}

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
    readonly themePreference: ThemePreference
    readonly theme: MobileTheme
    readonly dark: boolean
    /** True after the server rejected the stored secret with a 401. */
    readonly sessionExpired: boolean
    /** The server address from the expired session, kept to prefill sign-in. */
    readonly expiredServerUrl: string | null
    t(key: MessageKey): string
    setLocale(locale: MobileLocale): void
    setThemePreference(preference: ThemePreference): void
    connect(connection: Connection, projectId: string): Promise<void>
    setProjectId(projectId: string): Promise<void>
    disconnect(): Promise<void>
    expireSession(): Promise<void>
}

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
    locale: 'postdot.locale',
    theme: 'postdot.theme',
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
    const [themePreference, setThemePreferenceState] = useState<ThemePreference>('system')
    const [sessionExpired, setSessionExpired] = useState(false)
    const [expiredServerUrl, setExpiredServerUrl] = useState<string | null>(null)
    // The session ends once, even though a stale secret fails every screen
    // that reads at the same moment.
    const expiry = useRef(new SessionExpiryGate())
    const connectionRef = useRef<Connection | null>(null)
    useEffect(() => {
        connectionRef.current = connection
    }, [connection])

    useEffect(() => {
        if (SHOWCASE_ENABLED) {
            setConnection(showcaseConnection)
            setProjectIdState(showcaseData.project.id)
            setProjects([showcaseData.project])
            setReady(true)
            return
        }
        let cancelled = false
        void (async () => {
            const [storedConnection, storedProjectId, storedLocale, storedTheme] =
                await Promise.all([
                    tokenStorage.getItem(keys.connection),
                    tokenStorage.getItem(keys.projectId),
                    tokenStorage.getItem(keys.locale),
                    tokenStorage.getItem(keys.theme),
                ])
            if (cancelled) return
            if (storedLocale !== null) setLocaleState(resolveLocale(storedLocale))
            if (storedTheme === 'light' || storedTheme === 'dark' || storedTheme === 'system') {
                setThemePreferenceState(storedTheme)
            }
            if (storedProjectId !== null) setProjectIdState(storedProjectId)
            if (storedConnection !== null) {
                const clearStale = async () => {
                    await Promise.all([
                        tokenStorage.removeItem(keys.connection),
                        tokenStorage.removeItem(keys.projectId),
                    ])
                }
                try {
                    const parsed = JSON.parse(storedConnection) as Connection
                    // A stored address written before the https rule (for
                    // example plain http for a public host) is refused
                    // now: drop the session and let Connect explain that
                    // https is required, instead of resuming on http.
                    const normalizedServerUrl = normalizeServerUrl(parsed.serverUrl)
                    if (normalizedServerUrl === null) {
                        if (!cancelled) {
                            await clearStale()
                            setSessionExpired(true)
                            setExpiredServerUrl(parsed.serverUrl)
                        }
                    } else {
                        const restored: Connection = {
                            ...parsed,
                            serverUrl: normalizedServerUrl,
                        }
                        if (parsed.credentials.kind === 'cookie') {
                            const user = await fetchSessionUser(
                                restored.serverUrl,
                                parsed.credentials.cookie
                            )
                            if (user !== null) {
                                if (!cancelled) setConnection(restored)
                            } else if (!cancelled) {
                                await clearStale()
                            }
                        } else {
                            const validation = await validateApiKey(
                                restored.serverUrl,
                                parsed.credentials.token
                            )
                            if (validation === 'rejected') {
                                if (!cancelled) await clearStale()
                            } else if (!cancelled) {
                                setConnection(restored)
                            }
                        }
                    }
                } catch {
                    if (!cancelled) await clearStale()
                }
            }
            if (!cancelled) setReady(true)
        })()
        return () => {
            cancelled = true
        }
    }, [])

    const dark = themePreference === 'system' ? systemScheme === 'dark' : themePreference === 'dark'
    // The system scheme can still be unknown on the first frame. Holding
    // `ready` until it resolves keeps every themed surface, the floating
    // compose button included, on the scheme the device actually reports
    // instead of flipping colours between launches.
    const schemeSettled = themePreference !== 'system' || systemScheme !== null
    const theme = dark ? darkTheme : lightTheme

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
        await expiry.current.end(async () => {
            const serverUrl = connectionRef.current?.serverUrl ?? null
            // Forced expiry: erase push keys now and queue the server
            // deregistration for the next successful connection.
            await erasePushDeviceAfterSessionExpiry({
                storage: pushSecureStorage,
                bridge: pushBridge,
            })
            queryCache.clear()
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

    // Push registration (ADR-115): a no-op until the build is provisioned
    // with Firebase/APNs (`EXPO_PUBLIC_PUSH_ENABLED=true` plus the native
    // PostdotPush module), and never allowed to break sign-in. Native token
    // refresh (FCM onNewToken / APNs registration) only stores the token;
    // this sync — on sign-in and on every foreground — registers it.
    useEffect(() => {
        if (client === null || showcaseFetcher !== null) return
        const sync = async () => {
            await pushBridge?.requestPushRegistration?.().catch(() => undefined)
            return syncPushRegistrationAfterSignIn({
                storage: pushSecureStorage,
                bridge: pushBridge,
                getToken: createNativePushTokenProvider(
                    pushBridge,
                    Platform.OS === 'ios' ? 'ios' : 'android'
                ),
                register: async input => unwrap(await client.api.user['push-devices'].post(input)),
            })
        }
        void sync()
        const subscription = NativeAppState.addEventListener('change', state => {
            if (state === 'active') void sync()
        })
        return () => subscription.remove()
    }, [client, showcaseFetcher, pushBridge])

    useEffect(() => {
        if (client === null) {
            setProjects([])
            return
        }
        let cancelled = false
        void (async () => {
            try {
                const loaded = await listProjects(client)
                if (!cancelled) setProjects(loaded)
            } catch (caught) {
                if (!cancelled && isAuthenticationError(caught)) {
                    await expireSession()
                }
                // Otherwise the picker falls back to the stored project id.
            }
        })()
        return () => {
            cancelled = true
        }
    }, [client, expireSession])

    const projectTimeZone = resolveProjectTimeZone(
        projects.find(project => project.id === projectId)?.timeZone
    )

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
        // A project switch changes every answer, so the previous project's
        // entries and running reads go with it.
        queryCache.clear()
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
        expiry.current.reset()
        setConnection(null)
        setProjectIdState(null)
        setProjects([])
        setSessionExpired(false)
        setExpiredServerUrl(null)
        await Promise.all([
            tokenStorage.removeItem(keys.connection),
            tokenStorage.removeItem(keys.projectId),
        ])
        if (current !== null && !SHOWCASE_ENABLED) {
            await signOutRequest(current.serverUrl, current.credentials)
        }
    }, [connection, client, pushBridge])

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
            t: (key: MessageKey) => translate(locale, key),
            setLocale,
            setThemePreference,
            connect,
            setProjectId,
            disconnect,
            expireSession,
        }),
        [
            client,
            connect,
            connection,
            dark,
            disconnect,
            expireSession,
            expiredServerUrl,
            locale,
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
        ]
    )

    return <AppContext.Provider value={value}>{children}</AppContext.Provider>
}
