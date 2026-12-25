import { useState } from 'react'
import { RefreshControl, ScrollView, Text } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { Page } from '../components/PageState'
import { ActionButton } from '../components/primitives/ActionButton'
import { GroupedSection } from '../components/primitives/GroupedSection'
import { SwitchRow } from '../components/primitives/SwitchRow'
import { showToast } from '../components/Toast'
import { ErrorBanner } from '../components/ui'
import { isAuthenticationError } from '../lib/api'
import {
    readComposerAssistSettings,
    saveComposerAssistSettings,
    type ComposerAssistSettings,
} from '../lib/assistant-settings'
import { formatLocaleNumber } from '../lib/dates'
import { queryCache, queryKeys } from '../lib/query-cache'
import { useApp } from '../lib/state'
import { fontFor } from '../lib/theme'
import { useCachedQuery } from '../lib/use-query'
import { useCloseGuard, useUnsavedBack } from '../lib/use-unsaved-back'

/** Installation toggle and usage count for writing suggestions in the composer. */
export function ComposerAssistSettingsScreen({ onClose }: { readonly onClose: () => void }) {
    const { say, connection: server } = useApp()
    const { requestClose, setGuard } = useCloseGuard(onClose)
    const settings = useCachedQuery(
        server === null ? null : queryKeys.composerAssistSettings(),
        () => readComposerAssistSettings(server!)
    )
    return (
        <Page title={say('composer_assist_settings_title')} onClose={requestClose} query={settings}>
            {data => (
                <ComposerAssistContent
                    settings={data}
                    refreshing={settings.isRefreshing}
                    onRefresh={() => void settings.refresh()}
                    onClose={onClose}
                    setGuard={setGuard}
                />
            )}
        </Page>
    )
}

function ComposerAssistContent({
    settings,
    refreshing,
    onRefresh,
    onClose,
    setGuard,
}: {
    readonly settings: ComposerAssistSettings
    readonly refreshing: boolean
    readonly onRefresh: () => void
    readonly onClose: () => void
    readonly setGuard: (next: (() => void) | null) => void
}) {
    const { say, theme, locale, connection: server, expireSession } = useApp()
    const insets = useSafeAreaInsets()
    const [enabled, setEnabled] = useState(settings.enabled)
    const [pending, setPending] = useState(false)
    const [problem, setProblem] = useState<string | null>(null)
    const dirty = enabled !== settings.enabled
    const usageCount = Object.values(settings.usage).reduce((total, count) => total + count, 0)

    useUnsavedBack({ dirty, busy: pending, onClose, setGuard })

    async function save() {
        if (pending || !dirty) return
        setPending(true)
        setProblem(null)
        try {
            const saved = await saveComposerAssistSettings(server!, enabled)
            queryCache.set(queryKeys.composerAssistSettings(), saved)
            queryCache.invalidate(queryKeys.writingHelp())
            setEnabled(saved.enabled)
            showToast(say('common_save'))
        } catch (caught) {
            if (isAuthenticationError(caught)) void expireSession()
            else setProblem(say('common_settings_save_error_message'))
        } finally {
            setPending(false)
        }
    }

    return (
        <ScrollView
            refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
            contentContainerStyle={{
                padding: 20,
                gap: 20,
                paddingBottom: insets.bottom + 24,
            }}>
            <GroupedSection>
                <SwitchRow
                    label={say('composer_assist_settings_enabled')}
                    hint={say('composer_assist_settings_description')}
                    value={enabled}
                    disabled={pending}
                    onChange={next => {
                        setEnabled(next)
                        setProblem(null)
                    }}
                />
            </GroupedSection>
            {usageCount > 0 ? (
                <Text
                    style={{
                        paddingHorizontal: 4,
                        color: theme.muted,
                        fontFamily: fontFor(400, locale),
                        fontSize: 13,
                        lineHeight: 18,
                    }}>
                    {say('composer_assist_usage', {
                        count: formatLocaleNumber(locale, usageCount),
                    })}
                </Text>
            ) : null}
            {problem === null ? null : <ErrorBanner message={problem} />}
            {dirty ? (
                <ActionButton
                    label={say('common_save')}
                    loading={pending}
                    disabled={pending}
                    onPress={() => void save()}
                />
            ) : null}
        </ScrollView>
    )
}
