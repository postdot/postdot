import type { Project } from '@postdot/client'
import { useState } from 'react'
import { Pressable, Text, View } from 'react-native'

import { PostdotLogo } from '../components/brand/PostdotLogo'
import {
    AppButton,
    ErrorBanner,
    LoadingRow,
    MutedText,
    ScrollScreen,
    Segmented,
    TextField,
    TitleRow,
} from '../components/ui'
import {
    checkServer,
    createMobileClient,
    listProjects,
    MobileApiError,
    signInWithEmail,
    type MobileCredentials,
} from '../lib/api'
import type { MobileLocale } from '../lib/i18n'
import { isPublicHttpServerUrl, normalizeServerUrl } from '../lib/server-url'
import { useApp } from '../lib/state'
import { isWebTarget } from '../lib/storage'
import { fontFor } from '../lib/theme'

type AuthMethod = 'email' | 'apiKey'
type Step = 'server' | 'auth' | 'project'

export function ConnectScreen() {
    const {
        t,
        locale,
        setLocale,
        themePreference,
        setThemePreference,
        theme,
        connect,
        sessionExpired,
        expiredServerUrl,
    } = useApp()
    const [step, setStep] = useState<Step>('server')
    const [serverInput, setServerInput] = useState(() => expiredServerUrl ?? '')
    const [serverUrl, setServerUrl] = useState<string | null>(null)
    const [serverVersion, setServerVersion] = useState<string | null>(null)
    const [serverError, setServerError] = useState<string | null>(null)
    const [checking, setChecking] = useState(false)
    const [method, setMethod] = useState<AuthMethod>('email')
    const [email, setEmail] = useState('')
    const [password, setPassword] = useState('')
    const [apiKey, setApiKey] = useState('')
    const [authError, setAuthError] = useState<string | null>(null)
    const [cookieNote, setCookieNote] = useState(false)
    const [signingIn, setSigningIn] = useState(false)
    const [credentials, setCredentials] = useState<MobileCredentials | null>(null)
    const [userLabel, setUserLabel] = useState('')
    const [projects, setProjects] = useState<readonly Project[]>([])

    async function checkEnteredServer() {
        const normalized = normalizeServerUrl(serverInput)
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
        const result = await checkServer(normalized)
        setChecking(false)
        if (!result.ok) {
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
        setServerUrl(normalized)
        setServerVersion(result.version)
        setStep('auth')
    }

    async function finishSignIn(creds: MobileCredentials, label: string) {
        if (serverUrl === null) return
        setSigningIn(true)
        setAuthError(null)
        try {
            const client = createMobileClient(serverUrl, creds)
            const loaded = await listProjects(client)
            if (loaded.length === 0) {
                setAuthError(t('sign_in_failed'))
                return
            }
            setCredentials(creds)
            setUserLabel(label)
            setProjects(loaded)
            setStep('project')
            if (loaded.length === 1) {
                await connect({ serverUrl, credentials: creds, userLabel: label }, loaded[0]!.id)
            }
        } catch {
            setAuthError(t('sign_in_failed'))
        } finally {
            setSigningIn(false)
        }
    }

    async function submitEmail() {
        if (serverUrl === null) return
        setSigningIn(true)
        setAuthError(null)
        setCookieNote(false)
        try {
            const result = await signInWithEmail(serverUrl, email, password)
            await finishSignIn({ kind: 'cookie', cookie: result.cookie }, result.email)
        } catch (error) {
            if (error instanceof MobileApiError && error.code === 'cookie_unavailable') {
                setCookieNote(true)
                setMethod('apiKey')
            } else if (error instanceof MobileApiError && error.code === 'tls_error') {
                setAuthError(t('server_tls_error'))
            } else if (error instanceof MobileApiError && error.code === 'timeout') {
                setAuthError(t('request_timeout'))
            } else {
                setAuthError(t('sign_in_failed'))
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

    return (
        <ScrollScreen>
            <View style={{ alignItems: 'center', gap: 6, paddingTop: 8 }}>
                <PostdotLogo size={36} color={theme.foreground} />
                <Text
                    style={{
                        color: theme.foreground,
                        fontFamily: fontFor(600),
                        fontSize: 20,
                    }}>
                    {t('app_title')}
                </Text>
            </View>

            <View style={{ gap: 8 }}>
                <Text
                    style={{
                        color: theme.foreground,
                        fontFamily: fontFor(500),
                        fontSize: 13,
                    }}>
                    {t('language_label')}
                </Text>
                <Segmented<MobileLocale>
                    label={t('language_label')}
                    value={locale}
                    onChange={setLocale}
                    options={[
                        { value: 'en', label: 'English' },
                        { value: 'fr', label: 'Français' },
                        { value: 'de', label: 'Deutsch' },
                        { value: 'es', label: 'Español' },
                    ]}
                />
                <Segmented<MobileLocale>
                    label={t('language_label')}
                    value={locale}
                    onChange={setLocale}
                    options={[
                        { value: 'it', label: 'Italiano' },
                        { value: 'pt', label: 'Português' },
                        { value: 'nl', label: 'Nederlands' },
                        { value: 'pl', label: 'Polski' },
                    ]}
                />
                <Text
                    style={{
                        color: theme.foreground,
                        fontFamily: fontFor(500),
                        fontSize: 13,
                        marginTop: 4,
                    }}>
                    {t('theme_label')}
                </Text>
                <Segmented
                    label={t('theme_label')}
                    value={themePreference}
                    onChange={setThemePreference}
                    options={[
                        { value: 'system', label: t('theme_system') },
                        { value: 'light', label: t('theme_light') },
                        { value: 'dark', label: t('theme_dark') },
                    ]}
                />
            </View>

            {step === 'server' ? (
                <>
                    {sessionExpired ? (
                        <ErrorBanner
                            message={
                                expiredServerUrl !== null && isPublicHttpServerUrl(expiredServerUrl)
                                    ? t('server_http_public_error')
                                    : t('session_expired')
                            }
                        />
                    ) : null}
                    <TitleRow title={t('connect_title')} />
                    <MutedText>{t('connect_intro')}</MutedText>
                    <TextField
                        label={t('server_url_label')}
                        value={serverInput}
                        onChangeText={setServerInput}
                        hint={serverError ?? t('server_url_hint')}
                        error={
                            serverError !== null &&
                            (serverError === t('server_url_error') ||
                                serverError === t('server_http_public_error'))
                                ? serverError
                                : undefined
                        }
                        placeholder="https://postdot.example.com"
                        keyboardType="url"
                        testID="server-url"
                    />
                    {checking ? <LoadingRow label={t('server_checking')} /> : null}
                    <AppButton
                        label={t('continue_button')}
                        icon="link"
                        disabled={checking}
                        onPress={() => void checkEnteredServer()}
                        accessibilityLabel={t('continue_button')}
                    />
                </>
            ) : null}

            {step === 'auth' && serverUrl !== null ? (
                <>
                    <TitleRow
                        title={t('auth_sign_in_title')}
                        subtitle={`${t('server_ok')}: ${serverUrl}${
                            serverVersion !== null
                                ? ` (${t('server_version')} ${serverVersion})`
                                : ''
                        }`}
                    />
                    {showInsecureNote ? <MutedText>{t('server_insecure_note')}</MutedText> : null}
                    <Segmented<AuthMethod>
                        label={t('auth_method_email')}
                        value={method}
                        onChange={setMethod}
                        options={[
                            { value: 'email', label: t('auth_method_email') },
                            { value: 'apiKey', label: t('auth_method_key') },
                        ]}
                    />
                    {method === 'email' ? (
                        <>
                            <TextField
                                label={t('email_label')}
                                value={email}
                                onChangeText={setEmail}
                                keyboardType="email-address"
                                testID="email"
                            />
                            <TextField
                                label={t('password_label')}
                                value={password}
                                onChangeText={setPassword}
                                secureTextEntry
                                testID="password"
                            />
                            {authError !== null ? <ErrorBanner message={authError} /> : null}
                            {signingIn ? <LoadingRow label={t('signing_in')} /> : null}
                            <AppButton
                                label={t('sign_in_button')}
                                disabled={
                                    signingIn || email.trim().length === 0 || password.length === 0
                                }
                                onPress={() => void submitEmail()}
                            />
                        </>
                    ) : (
                        <>
                            <TextField
                                label={t('api_key_label')}
                                value={apiKey}
                                onChangeText={setApiKey}
                                hint={t('api_key_hint')}
                                secureTextEntry
                                testID="api-key"
                            />
                            {cookieNote ? <MutedText>{t('cookie_unavailable')}</MutedText> : null}
                            {authError !== null ? <ErrorBanner message={authError} /> : null}
                            {signingIn ? <LoadingRow label={t('signing_in')} /> : null}
                            <AppButton
                                label={t('sign_in_button')}
                                disabled={signingIn || apiKey.trim().length === 0}
                                onPress={() => void submitApiKey()}
                            />
                        </>
                    )}
                    {isWebTarget ? <MutedText>{t('web_memory_note')}</MutedText> : null}
                    <AppButton
                        label={t('switch_server')}
                        variant="quiet"
                        onPress={() => {
                            setStep('server')
                            setAuthError(null)
                        }}
                    />
                </>
            ) : null}

            {step === 'project' && serverUrl !== null && credentials !== null ? (
                <>
                    <TitleRow title={t('project_label')} subtitle={userLabel} />
                    {projects.map(project => (
                        <Pressable
                            key={project.id}
                            accessibilityRole="button"
                            accessibilityLabel={project.name}
                            onPress={() =>
                                void connect({ serverUrl, credentials, userLabel }, project.id)
                            }
                            style={({ pressed }) => ({
                                backgroundColor: theme.raised,
                                borderWidth: 1,
                                borderColor: theme.border,
                                borderRadius: 3,
                                padding: 14,
                                opacity: pressed ? 0.8 : 1,
                            })}>
                            <Text
                                style={{
                                    color: theme.foreground,
                                    fontFamily: fontFor(500),
                                    fontSize: 15,
                                }}>
                                {project.name}
                            </Text>
                        </Pressable>
                    ))}
                </>
            ) : null}
        </ScrollScreen>
    )
}
