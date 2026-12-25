import {
    parseWebSearchBudget,
    webSearchCanTest,
    webSearchFormDirty,
    webSearchFormStart,
    webSearchKeepsKey,
    webSearchPayload,
    webSearchProviders,
    type WebSearchFormState,
} from '@postdot/core/assistant-settings-forms'
import { useState } from 'react'
import { RefreshControl, ScrollView, Text, View } from 'react-native'
import { KeyboardAvoidingView } from 'react-native-keyboard-controller'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { Page } from '../components/PageState'
import { ActionButton } from '../components/primitives/ActionButton'
import { GroupedSection } from '../components/primitives/GroupedSection'
import { MenuRow } from '../components/primitives/MenuRow'
import { TextField } from '../components/primitives/TextField'
import { showToast } from '../components/Toast'
import { ErrorBanner } from '../components/ui'
import { isAuthenticationError } from '../lib/api'
import {
    readWebSearchSettings,
    saveWebSearchSettings,
    testWebSearchSettings,
    type WebSearchSettings,
} from '../lib/assistant-settings'
import { webSearchProblem, webSearchProviderLabel } from '../lib/assistant-settings-words'
import { formatLocaleNumber } from '../lib/dates'
import { queryCache, queryKeys } from '../lib/query-cache'
import { useApp } from '../lib/state'
import { fontFor } from '../lib/theme'
import { useCachedQuery } from '../lib/use-query'
import { useCloseGuard, useUnsavedBack } from '../lib/use-unsaved-back'

/** Assistant web search service, credentials, daily budgets and live test. */
export function WebSearchSettingsScreen({ onClose }: { readonly onClose: () => void }) {
    const { say, connection: server } = useApp()
    const { requestClose, setGuard } = useCloseGuard(onClose)
    const settings = useCachedQuery(server === null ? null : queryKeys.webSearchSettings(), () =>
        readWebSearchSettings(server!)
    )
    return (
        <Page title={say('web_search_settings_title')} onClose={requestClose} query={settings}>
            {data => (
                <WebSearchForm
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

function WebSearchForm({
    saved,
    refreshing,
    onRefresh,
    onClose,
    setGuard,
}: {
    readonly saved: WebSearchSettings
    readonly refreshing: boolean
    readonly onRefresh: () => void
    readonly onClose: () => void
    readonly setGuard: (next: (() => void) | null) => void
}) {
    const { say, theme, locale, connection: server, expireSession } = useApp()
    const insets = useSafeAreaInsets()
    const [form, setForm] = useState<WebSearchFormState>(() => webSearchFormStart(saved))
    const [pending, setPending] = useState<'save' | 'test' | null>(null)
    const [problem, setProblem] = useState<string | null>(null)
    const [answered, setAnswered] = useState<string | null>(null)

    const searxngLabel = say('web_search_settings_provider_searxng')
    const keyKept = webSearchKeepsKey(form, saved)
    const tinyfish = form.provider === 'tinyfish'
    const searchesInvalid = parseWebSearchBudget(form.searchesPerDay) === undefined
    const pageReadsInvalid = parseWebSearchBudget(form.pageReadsPerDay) === undefined
    const budgetsInvalid = searchesInvalid || pageReadsInvalid
    const canTest = webSearchCanTest(form, keyKept)
    const dirty = webSearchFormDirty(form, saved)

    useUnsavedBack({ dirty, busy: pending !== null, onClose, setGuard })

    function update(patch: Partial<WebSearchFormState>) {
        setForm(previous => ({ ...previous, ...patch }))
        setProblem(null)
        setAnswered(null)
    }

    async function run(kind: 'save' | 'test', work: () => Promise<void>) {
        setPending(kind)
        setProblem(null)
        setAnswered(null)
        try {
            await work()
        } catch (caught) {
            if (isAuthenticationError(caught)) void expireSession()
            else setProblem(say(webSearchProblem(caught)))
        } finally {
            setPending(null)
        }
    }

    const save = () => {
        if (budgetsInvalid) {
            setProblem(say('settings_limits_out_of_range'))
            return
        }
        return run('save', async () => {
            const next = await saveWebSearchSettings(server!, webSearchPayload(form, saved))
            queryCache.set(queryKeys.webSearchSettings(), next)
            setForm(webSearchFormStart(next))
            showToast(
                next.ready
                    ? say('web_search_settings_saved')
                    : say('web_search_settings_saved_incomplete')
            )
        })
    }

    const test = () =>
        run('test', async () => {
            const result = await testWebSearchSettings(server!, webSearchPayload(form, saved))
            if (result.ok)
                setAnswered(
                    say('web_search_settings_test_ok', {
                        seconds: formatLocaleNumber(
                            locale,
                            Math.round(result.latencyMs / 100) / 10
                        ),
                        results: formatLocaleNumber(locale, result.results),
                    })
                )
            else setProblem(say('web_search_settings_test_failed', { detail: result.message }))
        })

    const note = (text: string) => (
        <Text
            style={{
                paddingHorizontal: 4,
                color: theme.muted,
                fontFamily: fontFor(400, locale),
                fontSize: 13,
                lineHeight: 18,
            }}>
            {text}
        </Text>
    )

    return (
        <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding">
            <ScrollView
                keyboardShouldPersistTaps="handled"
                refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
                contentContainerStyle={{ padding: 20, gap: 20, paddingBottom: 24 }}>
                {note(say('web_search_settings_description'))}
                {saved.ready ? null : note(say('web_search_settings_not_ready'))}
                {saved.source === 'deployment' ? note(say('assistant_settings_deployment')) : null}

                <GroupedSection>
                    <MenuRow
                        label={say('web_search_settings_provider')}
                        value={webSearchProviderLabel(form.provider, searxngLabel)}
                        disabled={pending !== null}
                        groups={[
                            webSearchProviders.map(provider => ({
                                id: provider,
                                label: webSearchProviderLabel(provider, searxngLabel),
                                selected: provider === form.provider,
                                onPress: () => update({ provider }),
                            })),
                        ]}
                    />
                </GroupedSection>

                {tinyfish ? (
                    <View style={{ gap: 8 }}>
                        <TextField
                            ltr
                            secureTextEntry
                            label={say('assistant_settings_api_key')}
                            hint={say('web_search_settings_api_key_hint')}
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
                ) : (
                    <TextField
                        ltr
                        label={say('web_search_settings_searxng_url')}
                        hint={say('web_search_settings_searxng_url_hint')}
                        placeholder="http://searxng:8080"
                        keyboardType="url"
                        autoComplete="off"
                        editable={pending === null}
                        value={form.searxngUrl}
                        onChangeText={searxngUrl => update({ searxngUrl })}
                    />
                )}

                <View style={{ gap: 16 }}>
                    <Text
                        accessibilityRole="header"
                        style={{
                            paddingHorizontal: 4,
                            color: theme.muted,
                            fontFamily: fontFor(500, locale),
                            fontSize: 13,
                        }}>
                        {say('assistant_settings_limits')}
                    </Text>
                    <TextField
                        label={say('web_search_settings_searches_per_day')}
                        hint={say('web_search_settings_searches_per_day_hint')}
                        keyboardType="number-pad"
                        editable={pending === null}
                        value={form.searchesPerDay}
                        {...(searchesInvalid ? { error: say('settings_limits_out_of_range') } : {})}
                        onChangeText={searchesPerDay => update({ searchesPerDay })}
                    />
                    <TextField
                        label={say('web_search_settings_page_reads_per_day')}
                        hint={say('web_search_settings_page_reads_per_day_hint')}
                        keyboardType="number-pad"
                        editable={pending === null}
                        value={form.pageReadsPerDay}
                        {...(pageReadsInvalid
                            ? { error: say('settings_limits_out_of_range') }
                            : {})}
                        onChangeText={pageReadsPerDay => update({ pageReadsPerDay })}
                    />
                    {note(
                        tinyfish
                            ? say('web_search_settings_privacy_tinyfish')
                            : say('web_search_settings_privacy_searxng')
                    )}
                    {note(say('web_search_settings_pages'))}
                </View>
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
                        disabled={pending !== null || !canTest}
                        onPress={() => void test()}
                    />
                    <ActionButton
                        style={{ flex: 1 }}
                        label={say('common_save')}
                        loading={pending === 'save'}
                        disabled={pending !== null || !dirty || budgetsInvalid}
                        onPress={() => void save()}
                    />
                </View>
            </View>
        </KeyboardAvoidingView>
    )
}
