import type { PostdotClient, Project } from '@postdot/client'
import * as Localization from 'expo-localization'
import {
    createContext,
    useCallback,
    useContext,
    useEffect,
    useMemo,
    useState,
    type ReactNode,
} from 'react'
import { useColorScheme } from 'react-native'

import {
    createMobileClient,
    fetchSessionUser,
    listProjects,
    signOut as signOutRequest,
    validateApiKey,
    type MobileCredentials,
} from './api'
import { resolveProjectTimeZone } from './date-time'
import { resolveLocale, translate, type MessageKey, type MobileLocale } from './i18n'
import { tokenStorage } from './storage'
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
    readonly themePreference: ThemePreference
    readonly theme: MobileTheme
    readonly dark: boolean
    t(key: MessageKey): string
    setLocale(locale: MobileLocale): void
    setThemePreference(preference: ThemePreference): void
    connect(connection: Connection, projectId: string): Promise<void>
    setProjectId(projectId: string): Promise<void>
    disconnect(): Promise<void>
}

const AppContext = createContext<AppState | null>(null)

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

    useEffect(() => {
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
                    if (parsed.credentials.kind === 'cookie') {
                        const user = await fetchSessionUser(
                            parsed.serverUrl,
                            parsed.credentials.cookie
                        )
                        if (user !== null) {
                            if (!cancelled) setConnection(parsed)
                        } else if (!cancelled) {
                            await clearStale()
                        }
                    } else {
                        const validation = await validateApiKey(
                            parsed.serverUrl,
                            parsed.credentials.token
                        )
                        if (validation === 'rejected') {
                            if (!cancelled) await clearStale()
                        } else if (!cancelled) {
                            setConnection(parsed)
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
    const theme = dark ? darkTheme : lightTheme

    const client = useMemo(
        () =>
            connection === null
                ? null
                : createMobileClient(connection.serverUrl, connection.credentials),
        [connection]
    )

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
            } catch {
                // The picker falls back to the stored project id.
            }
        })()
        return () => {
            cancelled = true
        }
    }, [client])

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
        setConnection(next)
        setProjectIdState(nextProjectId)
        await Promise.all([
            tokenStorage.setItem(keys.connection, JSON.stringify(next)),
            tokenStorage.setItem(keys.projectId, nextProjectId),
        ])
    }, [])

    const setProjectId = useCallback(async (next: string) => {
        setProjectIdState(next)
        await tokenStorage.setItem(keys.projectId, next)
    }, [])

    const disconnect = useCallback(async () => {
        const current = connection
        setConnection(null)
        setProjectIdState(null)
        setProjects([])
        await Promise.all([
            tokenStorage.removeItem(keys.connection),
            tokenStorage.removeItem(keys.projectId),
        ])
        if (current !== null) await signOutRequest(current.serverUrl, current.credentials)
    }, [connection])

    const value = useMemo<AppState>(
        () => ({
            ready,
            connection,
            projectId,
            projects,
            projectTimeZone,
            client,
            locale,
            themePreference,
            theme,
            dark,
            t: (key: MessageKey) => translate(locale, key),
            setLocale,
            setThemePreference,
            connect,
            setProjectId,
            disconnect,
        }),
        [
            client,
            connect,
            connection,
            dark,
            disconnect,
            locale,
            projectId,
            projects,
            projectTimeZone,
            ready,
            setLocale,
            setThemePreference,
            theme,
            themePreference,
        ]
    )

    return <AppContext.Provider value={value}>{children}</AppContext.Provider>
}
