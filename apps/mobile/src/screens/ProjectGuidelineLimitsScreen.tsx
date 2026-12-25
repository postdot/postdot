import { parseProjectGuidelineLimits } from '@postdot/core/assistant-settings-forms'
import { useState } from 'react'
import { RefreshControl, ScrollView, Text } from 'react-native'
import { KeyboardAvoidingView } from 'react-native-keyboard-controller'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { Page } from '../components/PageState'
import { ActionButton } from '../components/primitives/ActionButton'
import { TextField } from '../components/primitives/TextField'
import { showToast } from '../components/Toast'
import { ErrorBanner } from '../components/ui'
import { isAuthenticationError } from '../lib/api'
import {
    readProjectGuidelineLimits,
    saveProjectGuidelineLimits,
    type ProjectGuidelineLimits,
} from '../lib/assistant-settings'
import { queryCache, queryKeys } from '../lib/query-cache'
import { useApp } from '../lib/state'
import { fontFor } from '../lib/theme'
import { useCachedQuery } from '../lib/use-query'
import { useCloseGuard, useUnsavedBack } from '../lib/use-unsaved-back'

/** Installation limits for how many shared writing guidelines each project may keep. */
export function ProjectGuidelineLimitsScreen({ onClose }: { readonly onClose: () => void }) {
    const { say, connection: server } = useApp()
    const { requestClose, setGuard } = useCloseGuard(onClose)
    const limits = useCachedQuery(server === null ? null : queryKeys.guidelineLimits(), () =>
        readProjectGuidelineLimits(server!)
    )
    return (
        <Page title={say('guideline_settings_title')} onClose={requestClose} query={limits}>
            {data => (
                <GuidelineLimitsContent
                    limits={data}
                    refreshing={limits.isRefreshing}
                    onRefresh={() => void limits.refresh()}
                    onClose={onClose}
                    setGuard={setGuard}
                />
            )}
        </Page>
    )
}

function GuidelineLimitsContent({
    limits,
    refreshing,
    onRefresh,
    onClose,
    setGuard,
}: {
    readonly limits: ProjectGuidelineLimits
    readonly refreshing: boolean
    readonly onRefresh: () => void
    readonly onClose: () => void
    readonly setGuard: (next: (() => void) | null) => void
}) {
    const { say, theme, locale, connection: server, expireSession } = useApp()
    const insets = useSafeAreaInsets()
    const [maxEntries, setMaxEntries] = useState(String(limits.maxEntries))
    const [maxCharacters, setMaxCharacters] = useState(String(limits.maxCharacters))
    const [pending, setPending] = useState(false)
    const [problem, setProblem] = useState<string | null>(null)

    const parsed = parseProjectGuidelineLimits({ maxEntries, maxCharacters }, locale)
    const entriesInvalid = parsed.maxEntries === undefined
    const charactersInvalid = parsed.maxCharacters === undefined
    const invalid = entriesInvalid || charactersInvalid
    const dirty =
        parsed.maxEntries !== limits.maxEntries || parsed.maxCharacters !== limits.maxCharacters

    useUnsavedBack({ dirty, busy: pending, onClose, setGuard })

    async function save() {
        if (pending || parsed.maxEntries === undefined || parsed.maxCharacters === undefined) return
        setPending(true)
        setProblem(null)
        try {
            const next = await saveProjectGuidelineLimits(server!, {
                maxEntries: parsed.maxEntries,
                maxCharacters: parsed.maxCharacters,
            })
            queryCache.set(queryKeys.guidelineLimits(), next)
            setMaxEntries(String(next.maxEntries))
            setMaxCharacters(String(next.maxCharacters))
            showToast(say('common_save'))
        } catch (caught) {
            if (isAuthenticationError(caught)) void expireSession()
            else setProblem(say('assistant_settings_save_failed'))
        } finally {
            setPending(false)
        }
    }

    return (
        <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding">
            <ScrollView
                keyboardShouldPersistTaps="handled"
                refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
                contentContainerStyle={{
                    padding: 20,
                    gap: 16,
                    paddingBottom: insets.bottom + 24,
                }}>
                <Text
                    style={{
                        paddingHorizontal: 4,
                        color: theme.muted,
                        fontFamily: fontFor(400, locale),
                        fontSize: 13,
                        lineHeight: 18,
                    }}>
                    {say('guideline_settings_description')}
                </Text>

                <TextField
                    label={say('guideline_settings_entries')}
                    keyboardType="number-pad"
                    editable={!pending}
                    invalid={entriesInvalid}
                    value={maxEntries}
                    onChangeText={text => {
                        setMaxEntries(text)
                        setProblem(null)
                    }}
                />

                <TextField
                    label={say('guideline_settings_characters')}
                    keyboardType="number-pad"
                    editable={!pending}
                    invalid={charactersInvalid}
                    value={maxCharacters}
                    onChangeText={text => {
                        setMaxCharacters(text)
                        setProblem(null)
                    }}
                />

                {invalid ? <ErrorBanner message={say('settings_limits_out_of_range')} /> : null}
                {problem === null ? null : <ErrorBanner message={problem} />}

                <ActionButton
                    label={say('common_save')}
                    loading={pending}
                    disabled={pending || !dirty || invalid}
                    onPress={() => void save()}
                />
            </ScrollView>
        </KeyboardAvoidingView>
    )
}
