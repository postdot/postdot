import type { Project } from '@postdot/client'
import { isPublicHttpServerUrl, normalizeServerUrl } from '@postdot/core/server-url'
import {
    useCallback,
    useEffect,
    useMemo,
    useRef,
    useState,
    useSyncExternalStore,
    type ComponentRef,
} from 'react'
import { Pressable, Text, type TextInput, View } from 'react-native'
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller'
import { SafeAreaView } from 'react-native-safe-area-context'

import { ForgottenPasswordSheet } from '../components/account/ForgottenPasswordSheet'
import { NewAccountForm } from '../components/account/NewAccountForm'
import { PostdotLogo } from '../components/brand/PostdotLogo'
import { SolarIcon } from '../components/Icon'
import { AppearanceOptions, LanguageOptions, ProjectOptions } from '../components/pickers'
import { ActionButton } from '../components/primitives/ActionButton'
import { BottomSheet } from '../components/primitives/BottomSheet'
import { SegmentedControl } from '../components/primitives/SegmentedControl'
import { TextField } from '../components/primitives/TextField'
import { FirstProject } from '../components/project/FirstProject'
import { serverHostLabel } from '../components/tabs/tabs-logic'
import { ErrorBanner } from '../components/ui'
import {
    checkServer,
    createMobileClient,
    isAuthenticationError,
    isTimeoutError,
    listProjects,
    MobileApiError,
    signInWithCode,
    signInWithEmail,
    type CodeNeeded,
    type MobileCredentials,
} from '../lib/api'
import {
    passwordOnly,
    readSignInWays,
    signInWithBrowser,
    type BrowserWay,
} from '../lib/browser-sign-in'
import { connectStart } from '../lib/connection'
import {
    acceptInvitation,
    acceptRefusal,
    accountExists,
    createAccount,
    createFirstAccount,
    heldLink,
    holdLink,
    invitedEmailRefusal,
    newAccountRefusal,
    onHeldLink,
    parseJoinLink,
    readInvitedEmail,
    type Join,
    type NewAccount,
} from '../lib/join'
import { phoneBrowser } from '../lib/phone-browser'
import { peekPendingTarget } from '../lib/push'
import { useApp } from '../lib/state'
import { isWebTarget, tokenStorage } from '../lib/storage'
import { fontFor, RADIUS } from '../lib/theme'

type AuthMethod = 'email' | 'apiKey'
/** Somebody invited makes an account here, or signs in to the one they have. */
type Way = 'new' | 'known'
type Step = 'server' | 'auth' | 'project'

export function ConnectScreen() {
    const {
        locale,
        say,
        t,
        theme,
        connect,
        sessionExpired,
        expiredServerUrl,
        knownServerUrl,
        rememberServer,
    } = useApp()
    const [start] = useState(() => connectStart(expiredServerUrl ?? knownServerUrl))
    const [step, setStep] = useState<Step>(start.step)
    const [prefsOpen, setPrefsOpen] = useState(false)
    const [serverInput, setServerInput] = useState(start.input)
    const [serverUrl, setServerUrl] = useState(start.serverUrl)
    const [serverVersion, setServerVersion] = useState<string | null>(null)
    const [serverError, setServerError] = useState<string | null>(null)
    const [checking, setChecking] = useState(false)
    const [method, setMethod] = useState<AuthMethod>('email')
    const [email, setEmail] = useState('')
    const [password, setPassword] = useState('')
    const [apiKey, setApiKey] = useState('')
    const [authError, setAuthError] = useState<string | null>(null)
    // A credential refusal marks the sign-in fields themselves, as Studio
    // marks both fields (UX-958); a timeout or an unreachable server is not
    // a refusal and keeps the standalone line. Editing any field clears it.
    const [refused, setRefused] = useState(false)
    const [cookieNote, setCookieNote] = useState(false)
    const [signingIn, setSigningIn] = useState(false)
    const [credentials, setCredentials] = useState<MobileCredentials | null>(null)
    const [userLabel, setUserLabel] = useState('')
    const [projects, setProjects] = useState<readonly Project[]>([])

    useEffect(() => {
        if (start.serverUrl === null) return
        let live = true
        // Only to say which version answers: signing in tells what is wrong with a server.
        void checkServer(start.serverUrl).then(result => {
            if (live && result.ok) setServerVersion(result.version)
        })
        return () => {
            live = false
        }
    }, [start])

    const [ways, setWays] = useState(passwordOnly)
    const [inBrowser, setInBrowser] = useState<BrowserWay | null>(null)
    const [forgotten, setForgotten] = useState(false)
    useEffect(() => {
        if (start.serverUrl === null) return
        let live = true
        void readSignInWays(start.serverUrl).then(found => {
            if (live) setWays(found)
        })
        return () => {
            live = false
        }
    }, [start])

    // What the link brings, once its server is the one being signed in to.
    const [join, setJoin] = useState<Join | null>(null)
    const [invitedEmail, setInvitedEmail] = useState<string | null>(null)
    const [way, setWay] = useState<Way>('known')
    const invitation = join === null || join.kind === 'setup' ? null : join
    const makesFirst = ways.firstAccount !== null
    const makesAccount = makesFirst || (invitation !== null && way === 'new')

    // A link that opened the app stops at its server: the person sees where they are led first.
    const link = useSyncExternalStore(onHeldLink, heldLink, heldLink)
    const [shownLink, setShownLink] = useState<typeof link>(null)
    if (link !== shownLink) {
        setShownLink(link)
        if (link !== null) {
            setServerInput(link.serverUrl)
            setServerError(null)
            setStep('server')
        }
    }
    const typedLink = useMemo(() => {
        const pasted = parseJoinLink(serverInput)
        if (pasted !== null) return pasted
        const waiting = link ?? (join === null || serverUrl === null ? null : { serverUrl, join })
        return normalizeServerUrl(serverInput) === waiting?.serverUrl ? (waiting ?? null) : null
    }, [serverInput, link, join, serverUrl])
    const typedServer = typedLink?.serverUrl ?? normalizeServerUrl(serverInput)

    async function signInThroughBrowser(through: BrowserWay) {
        if (serverUrl === null || ways.studioUrl === null || signingIn || inBrowser !== null) return
        clearRefusal()
        setInBrowser(through)
        try {
            const result = await signInWithBrowser(serverUrl, ways.studioUrl, through, phoneBrowser)
            if (result !== null)
                await finishSignIn({ kind: 'cookie', cookie: result.cookie }, result.email)
        } catch (error) {
            setAuthError(
                error instanceof MobileApiError && error.code === 'APP_SIGN_IN_EXPIRED'
                    ? say('app_sign_in_expired_message')
                    : t(isTimeoutError(error) ? 'request_timeout' : 'sign_in_failed')
            )
        } finally {
            setInBrowser(null)
        }
    }

    async function checkEnteredServer() {
        const normalized = typedServer
        if (normalized === null) {
            setServerError(
                isPublicHttpServerUrl(serverInput)
                    ? t('server_http_public_error')
                    : t('server_url_error')
            )
            return
        }
        setChecking(true)
        setServerError(null)
        const [result, found] = await Promise.all([
            checkServer(normalized),
            readSignInWays(normalized),
        ])
        if (!result.ok) {
            setChecking(false)
            setServerError(
                result.reason === 'tls'
                    ? t('server_tls_error')
                    : result.reason === 'timeout'
                      ? t('server_timeout')
                      : result.reason === 'unreachable'
                        ? t('server_unreachable')
                        : t('not_postdot')
            )
            return
        }
        const brought = typedLink?.join ?? null
        let invited: string | null = null
        if (brought?.kind === 'installation') {
            try {
                invited = await readInvitedEmail(normalized, brought.token)
            } catch (caught) {
                setChecking(false)
                setServerError(say(invitedEmailRefusal(caught)))
                return
            }
        }
        setChecking(false)
        if (brought?.kind === 'setup' && found.firstAccount === null) {
            setAuthError(say('auth_setup_unavailable'))
        } else {
            clearRefusal()
        }
        holdLink(null)
        setWays(found)
        setJoin(brought)
        setInvitedEmail(invited)
        if (invited !== null) setEmail(invited)
        if (brought !== null) setMethod('email')
        // An invitation to the installation goes to somebody who has no account there yet.
        setWay(brought?.kind === 'installation' ? 'new' : 'known')
        setStarted(null)
        rememberServer(normalized)
        setServerUrl(normalized)
        setServerVersion(result.version)
        setStep('auth')
    }

    function clearRefusal() {
        setRefused(false)
        setAuthError(null)
    }

    async function finishSignIn(creds: MobileCredentials, label: string) {
        if (serverUrl === null) return
        setSigningIn(true)
        setAuthError(null)
        setRefused(false)
        try {
            if (invitation !== null && creds.kind === 'cookie') {
                try {
                    await acceptInvitation(serverUrl, creds.cookie, invitation)
                } catch (caught) {
                    setAuthError(say(acceptRefusal(caught)))
                    // The account exists from now on, whatever became of the invitation.
                    setWay('known')
                    return
                }
                // It is used up: trying again must only sign in.
                setJoin(null)
                setInvitedEmail(null)
            }
            const client = createMobileClient(serverUrl, creds)
            const loaded = await listProjects(client)
            setCredentials(creds)
            setUserLabel(label)
            setProjects(loaded)
            setStep('project')
            if (loaded.length === 0) return
            // A push tap that arrived signed out kept its target in secure
            // storage. When this account can see that project, land on it
            // directly instead of asking for a project first; the app
            // provider opens the publication once the session is in.
            const pending = await peekPendingTarget(tokenStorage).catch(() => null)
            const joined = invitation?.kind === 'workspace' ? invitation.projectId : null
            const pendingProjectId =
                joined !== null && loaded.some(p => p.id === joined)
                    ? joined
                    : pending?.name === 'publication' &&
                        loaded.some(p => p.id === pending.projectId)
                      ? pending.projectId
                      : null
            if (loaded.length === 1 || pendingProjectId !== null) {
                await connect(
                    { serverUrl, credentials: creds, userLabel: label },
                    pendingProjectId ?? loaded[0]!.id
                )
            }
        } catch (error) {
            // A slow server is not a rejected password: saying "sign in failed"
            // sends the person to retype a password that was never the problem.
            setAuthError(t(isTimeoutError(error) ? 'request_timeout' : 'sign_in_failed'))
            setRefused(isAuthenticationError(error))
        } finally {
            setSigningIn(false)
        }
    }

    async function submitNewAccount(account: NewAccount, token: string) {
        if (serverUrl === null || signingIn) return
        setSigningIn(true)
        clearRefusal()
        try {
            const result = makesFirst
                ? await createFirstAccount(
                      serverUrl,
                      account,
                      join?.kind === 'setup' ? join.token : token
                  )
                : await createAccount(serverUrl, account)
            setWays(now => ({ ...now, firstAccount: null }))
            setEmail(result.email)
            await finishSignIn({ kind: 'cookie', cookie: result.cookie }, result.email)
        } catch (error) {
            setAuthError(say(newAccountRefusal(error)))
            if (accountExists(error)) setWay('known')
            if (!(error instanceof MobileApiError)) return
            // The link was of an older start: the field comes back to type the right one.
            if (error.code === 'invalid_bootstrap_token') setJoin(null)
            if (error.code === 'already_claimed') setWays(now => ({ ...now, firstAccount: null }))
            if (error.code === 'cookie_unavailable') {
                setCookieNote(true)
                setWays(now => ({ ...now, firstAccount: null }))
                setMethod('apiKey')
            }
        } finally {
            setSigningIn(false)
        }
    }

    /** A wrong password is said plainly. Anything else says what the server answered. */
    function refusal(error: unknown): string {
        if (isAuthenticationError(error)) return say('auth_invalid_credentials')
        const why =
            error instanceof MobileApiError && error.status > 0
                ? [error.message, String(error.status)].filter(part => part !== '').join(', ')
                : ''
        return why === '' ? t('sign_in_failed') : `${t('sign_in_failed')} (${why})`
    }

    async function submitEmail() {
        if (serverUrl === null) return
        setSigningIn(true)
        setAuthError(null)
        setRefused(false)
        setCookieNote(false)
        try {
            const result =
                started === null
                    ? await signInWithEmail(serverUrl, email, password)
                    : await signInWithCode(serverUrl, started, code, codeKind, email)
            if ('codeNeeded' in result) {
                setCode('')
                setCodeKind('app')
                setStarted(result)
                setSigningIn(false)
                return
            }
            setStarted(null)
            await finishSignIn({ kind: 'cookie', cookie: result.cookie }, result.email)
        } catch (error) {
            if (error instanceof MobileApiError && error.code === 'cookie_unavailable') {
                setCookieNote(true)
                setMethod('apiKey')
            } else if (error instanceof MobileApiError && error.code === 'tls_error') {
                setAuthError(t('server_tls_error'))
            } else if (error instanceof MobileApiError && error.code === 'timeout') {
                setAuthError(t('request_timeout'))
            } else if (error instanceof MobileApiError && error.code === 'sign_in_expired') {
                setStarted(null)
                setAuthError(say('session_expired_title'))
            } else {
                setAuthError(
                    // Only a refused code is the code's fault.
                    started === null || !isAuthenticationError(error)
                        ? refusal(error)
                        : codeKind === 'app'
                          ? say('two_factor_error_code')
                          : say('two_factor_error_backup_code')
                )
                setRefused(isAuthenticationError(error))
            }
            setSigningIn(false)
        }
    }

    async function submitApiKey() {
        const token = apiKey.trim()
        if (token.length === 0) return
        await finishSignIn({ kind: 'apiKey', token }, t('auth_method_key'))
    }

    // Only local addresses may use plain http now; the note warns before
    // any credential is typed or sent on that connection.
    const showInsecureNote = serverUrl !== null && serverUrl.startsWith('http://')

    const [started, setStarted] = useState<CodeNeeded | null>(null)
    const [code, setCode] = useState('')
    const [codeKind, setCodeKind] = useState<'app' | 'backup'>('app')
    const passwordInput = useRef<ComponentRef<typeof TextInput>>(null)
    const filled =
        started !== null
            ? code.trim().length > 0
            : method === 'email'
              ? email.trim().length > 0 && password.length > 0
              : apiKey.trim().length > 0

    function signIn() {
        if (signingIn || !filled) return
        void (method === 'email' ? submitEmail() : submitApiKey())
    }

    const sessionClient = useMemo(
        () =>
            serverUrl === null || credentials === null
                ? null
                : createMobileClient(serverUrl, credentials),
        [serverUrl, credentials]
    )
    const openProject = useCallback(
        async (projectId: string) => {
            if (serverUrl !== null && credentials !== null)
                await connect({ serverUrl, credentials, userLabel }, projectId)
        },
        [connect, serverUrl, credentials, userLabel]
    )
    const noteStyle = {
        color: theme.muted,
        fontFamily: fontFor(400, locale),
        fontSize: 14,
        lineHeight: 20,
    }

    return (
        <SafeAreaView
            style={{ flex: 1, backgroundColor: theme.background }}
            edges={['top', 'left', 'right']}>
            <KeyboardAwareScrollView
                keyboardShouldPersistTaps="handled"
                contentContainerStyle={{
                    paddingHorizontal: 24,
                    paddingTop: 8,
                    paddingBottom: 40,
                    gap: 28,
                }}>
                <View style={{ alignItems: 'flex-end' }}>
                    <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={t('connect_preferences')}
                        onPress={() => setPrefsOpen(true)}
                        hitSlop={6}
                        style={({ pressed }) => ({
                            width: 48,
                            height: 48,
                            alignItems: 'center',
                            justifyContent: 'center',
                            borderRadius: RADIUS,
                            opacity: pressed ? 0.6 : 1,
                        })}>
                        <SolarIcon name="settings" color={theme.ink} size={22} />
                    </Pressable>
                </View>

                <View style={{ alignItems: 'center', gap: 16 }}>
                    <PostdotLogo size={48} color={theme.ink} />
                    <Text
                        style={{
                            color: theme.ink,
                            fontFamily: fontFor(600, locale),
                            fontSize: 30,
                        }}>
                        {t('app_title')}
                    </Text>
                    {step === 'server' ? (
                        <View style={{ alignItems: 'center', gap: 8 }}>
                            <Text
                                accessibilityRole="header"
                                style={{
                                    color: theme.ink,
                                    fontFamily: fontFor(600, locale),
                                    fontSize: 20,
                                    textAlign: 'center',
                                }}>
                                {t('connect_title')}
                            </Text>
                            <Text
                                style={{
                                    color: theme.muted,
                                    fontFamily: fontFor(400, locale),
                                    fontSize: 14,
                                    lineHeight: 20,
                                    textAlign: 'center',
                                }}>
                                {t('connect_intro')}
                            </Text>
                        </View>
                    ) : null}
                </View>

                {sessionExpired && step !== 'project' ? (
                    <ErrorBanner
                        message={
                            expiredServerUrl !== null && isPublicHttpServerUrl(expiredServerUrl)
                                ? t('server_http_public_error')
                                : t('session_expired')
                        }
                    />
                ) : null}

                {step === 'server' ? (
                    <View style={{ gap: 16 }}>
                        {typedLink === null ? null : (
                            <Text style={noteStyle}>
                                {typedLink.join.kind === 'setup'
                                    ? say('auth_setup_administrator_description')
                                    : say('auth_invitation_description')}
                            </Text>
                        )}
                        <TextField
                            label={t('server_url_label')}
                            value={serverInput}
                            onChangeText={setServerInput}
                            hint={`${t('server_url_hint')}\n${t('server_link_hint')}`}
                            error={serverError ?? undefined}
                            placeholder="https://postdot.example.com"
                            keyboardType="url"
                            autoComplete="url"
                            ltr
                            testID="server-url"
                            submit="go"
                            onSubmit={() => {
                                if (!checking && typedServer !== null) {
                                    void checkEnteredServer()
                                }
                            }}
                        />
                        <ActionButton
                            label={t('continue_button')}
                            loading={checking}
                            disabled={checking || typedServer === null}
                            onPress={() => void checkEnteredServer()}
                        />
                    </View>
                ) : null}

                {step === 'auth' && serverUrl !== null ? (
                    <View style={{ gap: 20 }}>
                        <View
                            style={{
                                flexDirection: 'row',
                                alignItems: 'center',
                                gap: 8,
                                minHeight: 52,
                                paddingStart: 16,
                                paddingEnd: 8,
                                borderRadius: RADIUS,
                                borderCurve: 'continuous',
                                backgroundColor: theme.recessed,
                            }}>
                            <SolarIcon name="link" color={theme.muted} size={16} />
                            <Text
                                numberOfLines={1}
                                style={{
                                    flex: 1,
                                    color: theme.ink,
                                    fontFamily: fontFor(500, locale),
                                    fontSize: 14,
                                }}>
                                {serverHostLabel(serverUrl)}
                                {serverVersion !== null
                                    ? ` (${t('server_version')} ${serverVersion})`
                                    : ''}
                            </Text>
                            <Pressable
                                accessibilityRole="button"
                                accessibilityLabel={t('switch_server')}
                                onPress={() => {
                                    setStep('server')
                                    setStarted(null)
                                    clearRefusal()
                                }}
                                hitSlop={8}
                                style={({ pressed }) => ({
                                    minHeight: 44,
                                    justifyContent: 'center',
                                    paddingHorizontal: 12,
                                    borderRadius: RADIUS,
                                    opacity: pressed ? 0.6 : 1,
                                })}>
                                <Text
                                    style={{
                                        color: theme.accent,
                                        fontFamily: fontFor(500, locale),
                                        fontSize: 14,
                                    }}>
                                    {t('change_action')}
                                </Text>
                            </Pressable>
                        </View>

                        <View style={{ gap: 6 }}>
                            <Text
                                accessibilityRole="header"
                                style={{
                                    color: theme.ink,
                                    fontFamily: fontFor(600, locale),
                                    fontSize: 22,
                                }}>
                                {started !== null
                                    ? say('two_factor_challenge_title')
                                    : makesFirst
                                      ? say('auth_setup_postdot')
                                      : invitation !== null
                                        ? say('auth_join_postdot')
                                        : t('auth_sign_in_title')}
                            </Text>
                            {started !== null ? null : makesFirst ? (
                                [
                                    say('auth_setup_step_admin'),
                                    say('auth_setup_step_close'),
                                    say('auth_setup_step_invite'),
                                ].map(line => (
                                    <Text key={line} style={noteStyle}>
                                        {line}
                                    </Text>
                                ))
                            ) : invitation !== null ? (
                                <Text style={noteStyle}>
                                    {say('auth_invitation_account_description')}
                                </Text>
                            ) : null}
                            {showInsecureNote ? (
                                <Text
                                    style={{
                                        color: theme.muted,
                                        fontFamily: fontFor(400, locale),
                                        fontSize: 13,
                                        lineHeight: 18,
                                    }}>
                                    {t('server_insecure_note')}
                                </Text>
                            ) : null}
                        </View>

                        {started === null && invitation !== null && !makesFirst ? (
                            <SegmentedControl<Way>
                                label={say('auth_invitation_account_choice_label')}
                                value={way}
                                onChange={next => {
                                    setWay(next)
                                    clearRefusal()
                                }}
                                options={[
                                    { value: 'new', label: say('auth_create_account_tab') },
                                    { value: 'known', label: say('auth_sign_in_tab') },
                                ]}
                            />
                        ) : null}
                        {started === null && invitation === null && !makesFirst ? (
                            <SegmentedControl<AuthMethod>
                                label={t('auth_sign_in_title')}
                                value={method}
                                onChange={nextMethod => {
                                    setMethod(nextMethod)
                                    clearRefusal()
                                }}
                                options={[
                                    { value: 'email', label: t('auth_method_email') },
                                    { value: 'apiKey', label: t('auth_method_key') },
                                ]}
                            />
                        ) : null}

                        {started !== null ? null : makesAccount ? (
                            <NewAccountForm
                                email={email}
                                onEmail={setEmail}
                                password={password}
                                onPassword={setPassword}
                                invitedEmail={makesFirst ? null : invitedEmail}
                                asksToken={ways.firstAccount === 'token' && join?.kind !== 'setup'}
                                busy={signingIn}
                                error={authError}
                                onSubmit={(account, token) => void submitNewAccount(account, token)}
                            />
                        ) : null}

                        {started !== null ? (
                            <View style={{ gap: 12 }}>
                                <Text
                                    style={{
                                        color: theme.muted,
                                        fontFamily: fontFor(400, locale),
                                        fontSize: 14,
                                        lineHeight: 20,
                                    }}>
                                    {codeKind === 'app'
                                        ? say('two_factor_challenge_app_description')
                                        : say('two_factor_challenge_backup_description')}
                                </Text>
                                <TextField
                                    key={codeKind}
                                    label={
                                        codeKind === 'app'
                                            ? say('two_factor_code_label')
                                            : say('two_factor_backup_code_label')
                                    }
                                    value={code}
                                    onChangeText={value => {
                                        setCode(value)
                                        if (refused) clearRefusal()
                                    }}
                                    error={refused ? (authError ?? undefined) : undefined}
                                    {...(codeKind === 'app'
                                        ? { keyboardType: 'number-pad' as const }
                                        : {})}
                                    autoComplete={codeKind === 'app' ? 'one-time-code' : 'off'}
                                    ltr
                                    testID="two-factor-code"
                                    submit="go"
                                    onSubmit={signIn}
                                />
                                <ActionButton
                                    variant="ghost"
                                    label={
                                        codeKind === 'app'
                                            ? say('two_factor_use_backup_code')
                                            : say('two_factor_use_app')
                                    }
                                    onPress={() => {
                                        setCode('')
                                        clearRefusal()
                                        setCodeKind(codeKind === 'app' ? 'backup' : 'app')
                                    }}
                                />
                            </View>
                        ) : makesAccount ? null : method === 'email' ? (
                            <View style={{ gap: 16 }}>
                                <TextField
                                    label={t('email_label')}
                                    value={email}
                                    onChangeText={value => {
                                        setEmail(value)
                                        if (refused) clearRefusal()
                                    }}
                                    invalid={refused}
                                    keyboardType="email-address"
                                    autoComplete="email"
                                    ltr
                                    testID="email"
                                    submit="next"
                                    onSubmit={() => passwordInput.current?.focus()}
                                />
                                <TextField
                                    label={t('password_label')}
                                    value={password}
                                    onChangeText={value => {
                                        setPassword(value)
                                        if (refused) clearRefusal()
                                    }}
                                    error={refused ? (authError ?? undefined) : undefined}
                                    secureTextEntry
                                    autoComplete="password"
                                    ltr
                                    testID="password"
                                    inputRef={passwordInput}
                                    submit="go"
                                    onSubmit={signIn}
                                />
                                <Pressable
                                    accessibilityRole="button"
                                    onPress={() => setForgotten(true)}
                                    hitSlop={8}
                                    style={({ pressed }) => ({
                                        alignSelf: 'flex-end',
                                        minHeight: 32,
                                        justifyContent: 'center',
                                        opacity: pressed ? 0.6 : 1,
                                    })}>
                                    <Text
                                        style={{
                                            color: theme.accent,
                                            fontFamily: fontFor(500, locale),
                                            fontSize: 14,
                                        }}>
                                        {say('auth_forgot_password')}
                                    </Text>
                                </Pressable>
                            </View>
                        ) : (
                            <View style={{ gap: 16 }}>
                                <TextField
                                    label={t('api_key_label')}
                                    value={apiKey}
                                    onChangeText={value => {
                                        setApiKey(value)
                                        if (refused) clearRefusal()
                                    }}
                                    error={refused ? (authError ?? undefined) : undefined}
                                    hint={t('api_key_hint')}
                                    secureTextEntry
                                    autoComplete="off"
                                    ltr
                                    testID="api-key"
                                    submit="go"
                                    onSubmit={signIn}
                                />
                                {cookieNote ? (
                                    <Text
                                        style={{
                                            color: theme.muted,
                                            fontFamily: fontFor(400, locale),
                                            fontSize: 13,
                                            lineHeight: 18,
                                        }}>
                                        {t('cookie_unavailable')}
                                    </Text>
                                ) : null}
                            </View>
                        )}

                        {authError !== null && !refused && !makesAccount ? (
                            <Text
                                accessibilityLiveRegion="polite"
                                style={{
                                    color: theme.danger,
                                    fontFamily: fontFor(400, locale),
                                    fontSize: 14,
                                    lineHeight: 19,
                                }}>
                                {authError}
                            </Text>
                        ) : null}

                        {makesAccount ? null : (
                            <ActionButton
                                label={
                                    started === null
                                        ? t('sign_in_button')
                                        : say('two_factor_challenge_submit')
                                }
                                loading={signingIn}
                                disabled={!filled || inBrowser !== null}
                                onPress={signIn}
                            />
                        )}
                        {started === null &&
                        !makesFirst &&
                        method === 'email' &&
                        ways.provider !== null ? (
                            <ActionButton
                                variant="secondary"
                                icon="login"
                                label={say('sso_sign_in_with', { provider: ways.provider })}
                                loading={inBrowser === 'sso'}
                                disabled={signingIn || inBrowser !== null}
                                onPress={() => void signInThroughBrowser('sso')}
                            />
                        ) : null}
                        {started === null &&
                        !makesAccount &&
                        method === 'email' &&
                        ways.passkeys ? (
                            <ActionButton
                                variant="secondary"
                                icon="fingerprint"
                                label={say('passkeys_sign_in')}
                                loading={inBrowser === 'passkey'}
                                disabled={signingIn || inBrowser !== null}
                                onPress={() => void signInThroughBrowser('passkey')}
                            />
                        ) : null}
                        {isWebTarget ? (
                            <Text
                                style={{
                                    color: theme.muted,
                                    fontFamily: fontFor(400, locale),
                                    fontSize: 13,
                                    textAlign: 'center',
                                }}>
                                {t('web_memory_note')}
                            </Text>
                        ) : null}
                    </View>
                ) : null}

                {step === 'project' && serverUrl !== null && credentials !== null ? (
                    <View style={{ gap: 16 }}>
                        <View style={{ gap: 4 }}>
                            <Text
                                accessibilityRole="header"
                                style={{
                                    color: theme.ink,
                                    fontFamily: fontFor(600, locale),
                                    fontSize: 22,
                                }}>
                                {t('project_label')}
                            </Text>
                            <Text
                                style={{
                                    color: theme.muted,
                                    fontFamily: fontFor(400, locale),
                                    fontSize: 14,
                                }}>
                                {userLabel}
                            </Text>
                        </View>
                        {projects.length === 0 && sessionClient !== null ? (
                            <FirstProject
                                client={sessionClient}
                                onMade={openProject}
                                onLeave={() => {
                                    setCredentials(null)
                                    setPassword('')
                                    setStep('auth')
                                }}
                            />
                        ) : (
                            <ProjectOptions
                                projects={projects}
                                projectId={null}
                                server={{ serverUrl, credentials }}
                                onSelect={projectId => void openProject(projectId)}
                            />
                        )}
                    </View>
                ) : null}
            </KeyboardAwareScrollView>

            {forgotten && serverUrl !== null ? (
                <ForgottenPasswordSheet
                    serverUrl={serverUrl}
                    studioUrl={ways.studioUrl ?? serverUrl}
                    email={email}
                    onClose={() => setForgotten(false)}
                />
            ) : null}
            <BottomSheet
                visible={prefsOpen}
                onClose={() => setPrefsOpen(false)}
                title={t('connect_preferences')}>
                <LanguageOptions />
                <AppearanceOptions />
            </BottomSheet>
        </SafeAreaView>
    )
}
