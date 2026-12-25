import {
    parseTranscriptionMaxSeconds,
    transcriptionCanQueryModels,
    transcriptionFormDirty,
    transcriptionFormStart,
    transcriptionKeepsKey,
    transcriptionLanguages,
    transcriptionPayload,
    transcriptionProviders,
    type TranscriptionFormState,
} from '@postdot/core/assistant-settings-forms'
import { useCallback, useEffect, useRef, useState } from 'react'
import { RefreshControl, ScrollView, Text, View } from 'react-native'
import { KeyboardAvoidingView } from 'react-native-keyboard-controller'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { Page } from '../components/PageState'
import { ActionButton } from '../components/primitives/ActionButton'
import { GroupedSection } from '../components/primitives/GroupedSection'
import { MenuRow } from '../components/primitives/MenuRow'
import { SwitchRow } from '../components/primitives/SwitchRow'
import { TextField } from '../components/primitives/TextField'
import { showToast } from '../components/Toast'
import { ErrorBanner } from '../components/ui'
import { isAuthenticationError } from '../lib/api'
import {
    listTranscriptionModels,
    readTranscriptionSettings,
    saveTranscriptionSettings,
    testTranscriptionSettings,
    type TranscriptionLiveModel,
    type TranscriptionSettings,
} from '../lib/assistant-settings'
import { transcriptionProblem, transcriptionProviderLabel } from '../lib/assistant-settings-words'
import { formatLocaleNumber } from '../lib/dates'
import { queryCache, queryKeys } from '../lib/query-cache'
import { useApp } from '../lib/state'
import { fontFor } from '../lib/theme'
import { useCachedQuery } from '../lib/use-query'
import { useCloseGuard, useUnsavedBack } from '../lib/use-unsaved-back'

/** Dictation settings: transcription provider, credentials, live models and recording limit. */
export function TranscriptionSettingsScreen({ onClose }: { readonly onClose: () => void }) {
    const { say, connection: server } = useApp()
    const { requestClose, setGuard } = useCloseGuard(onClose)
    const settings = useCachedQuery(
        server === null ? null : queryKeys.transcriptionSettings(),
        () => readTranscriptionSettings(server!)
    )
    return (
        <Page title={say('transcription_settings_title')} onClose={requestClose} query={settings}>
            {data => (
                <TranscriptionForm
                    saved={data}
                    refreshing={settings.isRefreshing}
                    onRefresh={() => void settings.refresh()}
                    onClose={onClose}
                    setGuard={setGuard}
                />
            )}
        </Page>
    )
}

function TranscriptionForm({
    saved,
    refreshing,
    onRefresh,
    onClose,
    setGuard,
}: {
    readonly saved: TranscriptionSettings
    readonly refreshing: boolean
    readonly onRefresh: () => void
    readonly onClose: () => void
    readonly setGuard: (next: (() => void) | null) => void
}) {
    const { say, theme, locale, connection: server, expireSession } = useApp()
    const insets = useSafeAreaInsets()
    const [form, setForm] = useState<TranscriptionFormState>(() => transcriptionFormStart(saved))
    const [pending, setPending] = useState<'save' | 'test' | null>(null)
    const [problem, setProblem] = useState<string | null>(null)
    const [answered, setAnswered] = useState<string | null>(null)
    const [models, setModels] = useState<readonly TranscriptionLiveModel[]>([])
    const [loadingModels, setLoadingModels] = useState(false)
    const [modelsError, setModelsError] = useState<string | null>(null)
    const [loadedOnce, setLoadedOnce] = useState(false)
    const requestToken = useRef(0)

    const compatibleLabel = say('transcription_settings_provider_compatible')
    const keyKept = transcriptionKeepsKey(form, saved)
    const maxSecondsInvalid = parseTranscriptionMaxSeconds(form.maxSeconds) === undefined
    const dirty = transcriptionFormDirty(form, saved)

    useUnsavedBack({ dirty, busy: pending !== null, onClose, setGuard })
    const canQuery =
        form.enabled &&
        transcriptionCanQueryModels({
            provider: form.provider,
            baseUrl: form.baseUrl,
            apiKey: form.apiKey,
            keyKept,
        })

    function update(patch: Partial<TranscriptionFormState>) {
        setForm(previous => ({ ...previous, ...patch }))
        setProblem(null)
        setAnswered(null)
    }

    const loadModels = useCallback(async () => {
        if (!canQuery || server === null) return
        const token = ++requestToken.current
        setLoadingModels(true)
        setModelsError(null)
        try {
            const result = await listTranscriptionModels(server, {
                provider: form.provider,
                baseUrl: form.provider === 'openai-compatible' ? form.baseUrl.trim() : '',
                ...(form.apiKey === undefined ? {} : { apiKey: form.apiKey }),
            })
            if (requestToken.current !== token) return
            setLoadedOnce(true)
            if (result.ok) {
                setModels(result.models)
            } else {
                setModels([])
                setModelsError(result.message)
            }
        } catch (caught) {
            if (requestToken.current !== token) return
            if (isAuthenticationError(caught)) void expireSession()
            else {
                setModels([])
                setModelsError(say('transcription_settings_models_empty_note'))
            }
        } finally {
            if (requestToken.current === token) setLoadingModels(false)
        }
    }, [canQuery, expireSession, form.apiKey, form.baseUrl, form.provider, say, server])

    useEffect(() => {
        requestToken.current += 1
        setModels([])
        setModelsError(null)
        setLoadedOnce(false)
        if (!canQuery) return
        const timer = setTimeout(() => {
            void loadModels()
        }, 350)
        return () => clearTimeout(timer)
    }, [canQuery, loadModels])

    async function run(kind: 'save' | 'test', work: () => Promise<void>) {
        setPending(kind)
        setProblem(null)
        setAnswered(null)
        try {
            await work()
        } catch (caught) {
            if (isAuthenticationError(caught)) void expireSession()
            else setProblem(say(transcriptionProblem(caught)))
        } finally {
            setPending(null)
        }
    }

    const save = () => {
        if (form.enabled && maxSecondsInvalid) {
            setProblem(say('settings_limits_out_of_range'))
            return
        }
        return run('save', async () => {
            const next = await saveTranscriptionSettings(
                server!,
                transcriptionPayload(form, saved.maxSeconds)
            )
            queryCache.set(queryKeys.transcriptionSettings(), next)
            queryCache.invalidate(queryKeys.chatStatus())
            setForm(transcriptionFormStart(next))
            showToast(
                next.enabled
                    ? say('transcription_settings_saved_on')
                    : say('transcription_settings_saved_off')
            )
        })
    }

    const test = () =>
        run('test', async () => {
            const result = await testTranscriptionSettings(
                server!,
                transcriptionPayload(form, saved.maxSeconds)
            )
            if (result.ok)
                setAnswered(
                    say('transcription_settings_test_ok', {
                        seconds: formatLocaleNumber(
                            locale,
                            Math.round(result.latencyMs / 100) / 10
                        ),
                    })
                )
            else setProblem(say('transcription_settings_test_failed', { detail: result.message }))
        })

    const note = (text: string, color = theme.muted) => (
        <Text
            style={{
                paddingHorizontal: 4,
                color,
                fontFamily: fontFor(400, locale),
                fontSize: 13,
                lineHeight: 18,
            }}>
            {text}
        </Text>
    )

    const selectedLanguage =
        transcriptionLanguages.find(({ code }) => code === form.language)?.nativeName ||
        say('transcription_settings_language_auto_label')
    const own = form.provider === 'openai-compatible'
    const liveIds = models.map(item => item.id)

    return (
        <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding">
            <ScrollView
                keyboardShouldPersistTaps="handled"
                refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
                contentContainerStyle={{ padding: 20, gap: 20, paddingBottom: 24 }}>
                {note(say('transcription_settings_description'))}
                {saved.source === 'deployment' ? note(say('assistant_settings_deployment')) : null}

                <GroupedSection>
                    <SwitchRow
                        label={say('transcription_settings_enabled')}
                        hint={say('transcription_settings_enabled_description')}
                        value={form.enabled}
                        disabled={pending !== null}
                        onChange={enabled => update({ enabled })}
                    />
                </GroupedSection>

                {form.enabled ? (
                    <>
                        <GroupedSection>
                            <MenuRow
                                label={say('assistant_settings_provider')}
                                value={transcriptionProviderLabel(form.provider, compatibleLabel)}
                                disabled={pending !== null}
                                groups={[
                                    transcriptionProviders.map(provider => ({
                                        id: provider,
                                        label: transcriptionProviderLabel(
                                            provider,
                                            compatibleLabel
                                        ),
                                        selected: provider === form.provider,
                                        onPress: () =>
                                            update({
                                                provider,
                                                ...(provider !== form.provider
                                                    ? { model: '' }
                                                    : {}),
                                            }),
                                    })),
                                ]}
                            />
                        </GroupedSection>

                        {own ? (
                            <TextField
                                ltr
                                label={say('assistant_settings_base_url')}
                                hint={say('transcription_settings_base_url_hint')}
                                placeholder="http://speaches:8000/v1"
                                keyboardType="url"
                                autoComplete="off"
                                editable={pending === null}
                                value={form.baseUrl}
                                onChangeText={baseUrl => update({ baseUrl })}
                            />
                        ) : null}

                        <View style={{ gap: 8 }}>
                            <TextField
                                ltr
                                secureTextEntry
                                label={say('assistant_settings_api_key')}
                                hint={
                                    own
                                        ? say('assistant_settings_api_key_hint_server')
                                        : say('assistant_settings_api_key_hint')
                                }
                                {...(keyKept
                                    ? { placeholder: say('assistant_settings_api_key_saved') }
                                    : {})}
                                autoComplete="off"
                                editable={pending === null}
                                value={form.apiKey ?? ''}
                                onChangeText={typed => update({ apiKey: typed || undefined })}
                            />
                            {keyKept && form.apiKey === undefined ? (
                                <ActionButton
                                    variant="ghost"
                                    label={say('assistant_settings_api_key_remove')}
                                    disabled={pending !== null}
                                    onPress={() => update({ apiKey: null })}
                                />
                            ) : null}
                        </View>

                        <View style={{ gap: 10 }}>
                            {liveIds.length > 0 ? (
                                <GroupedSection>
                                    <MenuRow
                                        label={say('assistant_settings_model')}
                                        value={
                                            form.model.trim() ||
                                            say('transcription_settings_error_model')
                                        }
                                        disabled={pending !== null}
                                        groups={[
                                            liveIds.map(id => ({
                                                id,
                                                label: id,
                                                selected: form.model.trim() === id,
                                                onPress: () => update({ model: id }),
                                            })),
                                        ]}
                                    />
                                </GroupedSection>
                            ) : null}
                            <TextField
                                ltr
                                label={say('assistant_settings_model')}
                                hint={
                                    modelsError !== null
                                        ? undefined
                                        : loadedOnce && liveIds.length === 0
                                          ? say('transcription_settings_models_empty_note')
                                          : liveIds.length > 0
                                            ? say('assistant_settings_model_hint_catalog')
                                            : say('transcription_settings_model_hint')
                                }
                                {...(modelsError === null ? {} : { error: modelsError })}
                                maxLength={200}
                                autoComplete="off"
                                editable={pending === null}
                                value={form.model}
                                onChangeText={model => update({ model })}
                            />
                            {canQuery ? (
                                <ActionButton
                                    variant="ghost"
                                    icon="restart"
                                    label={
                                        loadingModels
                                            ? say('transcription_settings_models_loading_label')
                                            : say('transcription_settings_models_refresh_button')
                                    }
                                    loading={loadingModels}
                                    disabled={pending !== null}
                                    onPress={() => void loadModels()}
                                />
                            ) : null}
                        </View>

                        <GroupedSection>
                            <MenuRow
                                label={say('transcription_settings_language_label')}
                                value={selectedLanguage}
                                disabled={pending !== null}
                                groups={[
                                    transcriptionLanguages.map(({ code, nativeName }) => ({
                                        id: code || 'auto',
                                        label:
                                            nativeName ||
                                            say('transcription_settings_language_auto_label'),
                                        selected: code === form.language,
                                        onPress: () => update({ language: code }),
                                    })),
                                ]}
                            />
                        </GroupedSection>

                        <TextField
                            label={say('transcription_settings_vocabulary_label')}
                            hint={say('transcription_settings_vocabulary_hint')}
                            maxLength={1000}
                            autoCapitalize="sentences"
                            editable={pending === null}
                            value={form.vocabulary}
                            onChangeText={vocabulary => update({ vocabulary })}
                        />

                        <TextField
                            label={say('transcription_settings_max_seconds')}
                            hint={say('transcription_settings_max_seconds_hint')}
                            keyboardType="number-pad"
                            editable={pending === null}
                            value={form.maxSeconds}
                            {...(maxSecondsInvalid
                                ? { error: say('settings_limits_out_of_range') }
                                : {})}
                            onChangeText={maxSeconds => update({ maxSeconds })}
                        />

                        {note(say('transcription_settings_privacy'))}
                    </>
                ) : null}
            </ScrollView>

            <View
                style={{
                    gap: 10,
                    paddingHorizontal: 20,
                    paddingTop: 10,
                    paddingBottom: insets.bottom + 12,
                    backgroundColor: theme.background,
                }}>
                {problem === null ? null : <ErrorBanner message={problem} />}
                {answered === null ? null : (
                    <Text
                        accessibilityLiveRegion="polite"
                        style={{
                            color: theme.ink,
                            fontFamily: fontFor(500, locale),
                            fontSize: 14,
                        }}>
                        {answered}
                    </Text>
                )}
                <View style={{ flexDirection: 'row', gap: 10 }}>
                    {form.enabled ? (
                        <ActionButton
                            style={{ flex: 1 }}
                            numberOfLines={2}
                            fontSize={15}
                            variant="secondary"
                            label={
                                pending === 'test'
                                    ? say('assistant_settings_testing')
                                    : say('assistant_settings_test')
                            }
                            loading={pending === 'test'}
                            disabled={pending !== null || form.model.trim() === ''}
                            onPress={() => void test()}
                        />
                    ) : null}
                    <ActionButton
                        style={{ flex: 1 }}
                        label={say('common_save')}
                        loading={pending === 'save'}
                        disabled={pending !== null || !dirty || (form.enabled && maxSecondsInvalid)}
                        onPress={() => void save()}
                    />
                </View>
            </View>
        </KeyboardAvoidingView>
    )
}
