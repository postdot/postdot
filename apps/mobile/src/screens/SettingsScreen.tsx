import { useCallback, useEffect, useMemo, useState } from 'react'
import { Linking, Pressable, ScrollView, Switch, Text, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'

import { ProjectMark } from '../components/brand/ProjectMark'
import { SolarIcon } from '../components/Icon'
import { AppearanceOptions, LanguageOptions, ProjectOptions } from '../components/pickers'
import { ActionButton } from '../components/primitives/ActionButton'
import { BottomSheet } from '../components/primitives/BottomSheet'
import { GroupedSection } from '../components/primitives/GroupedSection'
import { SettingsRow } from '../components/primitives/SettingsRow'
import { currentProject, serverHostLabel } from '../components/tabs/tabs-logic'
import { ConfirmSubject, ErrorBanner, LoadingRow } from '../components/ui'
import {
    getPersonalNotificationSettings,
    isAuthenticationError,
    listAssistantModelChoices,
    setPersonalNotificationPreference,
} from '../lib/api'
import { formatList } from '../lib/list-format'
import {
    mobileChannelPresent,
    mobilePreferences,
    mobilePushChannelId,
    notificationKindLabelKey,
    withPreferenceEnabled,
    type PersonalEventKind,
    type PersonalNotificationPreference,
} from '../lib/notifications'
import { appearanceLabelKey, languageNameFor } from '../lib/pickers'
import { loadNativePushBridge } from '../lib/push-native'
import { queryKeys } from '../lib/query-cache'
import { useApp } from '../lib/state'
import { contentTextStyle } from '../lib/text-direction'
import { fontFor, RADIUS_SM } from '../lib/theme'
import { useCachedQuery } from '../lib/use-query'

/**
 * Installation, account, language, appearance and project settings
 * as native grouped sections. Rendered as a stack route so the
 * Android back button and deep links reach it the same way as every
 * other screen.
 */
export function SettingsScreen({ onClose }: { readonly onClose: () => void }) {
    const {
        say,
        t,
        theme,
        connection,
        client,
        projectId,
        projects,
        disconnect,
        setProjectId,
        locale,
        rtl,
        themePreference,
        expireSession,
    } = useApp()
    const [languageOpen, setLanguageOpen] = useState(false)
    const [appearanceOpen, setAppearanceOpen] = useState(false)
    const [projectOpen, setProjectOpen] = useState(false)
    const [signOutOpen, setSignOutOpen] = useState(false)
    const current = currentProject(projects, projectId)

    // What the assistant runs on. It is set up in Studio, where its keys are typed: the row
    // says whether it is, and opens that page.
    const loadAssistant = useCallback(
        (signal: AbortSignal) =>
            connection === null
                ? Promise.resolve(null)
                : listAssistantModelChoices(connection, signal),
        [connection]
    )
    const assistant = useCachedQuery(queryKeys.assistantModels(), loadAssistant)
    const assistantState =
        assistant.data === undefined
            ? ''
            : assistant.data === null || assistant.data.length === 0
              ? t('assistant_not_configured_title')
              : formatList(
                    locale,
                    assistant.data.map(({ label }) => label)
                )

    // Personal notification toggles for the mobile push channel. The
    // section explains itself when push cannot arrive: no native bridge
    // in this build, or no registered device column from the server.
    const pushBridge = useMemo(() => loadNativePushBridge(), [])
    const loadNotifications = useCallback(
        async (signal: AbortSignal) => {
            if (client === null) return null
            return getPersonalNotificationSettings(client, signal)
        },
        [client]
    )
    const notificationSettings = useCachedQuery(
        pushBridge === null ? null : queryKeys.userNotifications(),
        loadNotifications
    )
    const notificationData = notificationSettings.data ?? null
    const [notificationPrefs, setNotificationPrefs] = useState<
        readonly PersonalNotificationPreference[] | null
    >(null)
    const [notificationToggleFailed, setNotificationToggleFailed] = useState(false)
    useEffect(() => {
        if (notificationData !== null) setNotificationPrefs(notificationData.preferences)
        if (isAuthenticationError(notificationSettings.error)) void expireSession()
    }, [notificationData, notificationSettings.error, expireSession])

    async function toggleNotification(kind: PersonalEventKind, enabled: boolean) {
        if (client === null || notificationPrefs === null) return
        const previous = notificationPrefs
        setNotificationPrefs(withPreferenceEnabled(previous, kind, enabled))
        setNotificationToggleFailed(false)
        try {
            await setPersonalNotificationPreference(client, {
                eventKind: kind,
                channel: mobilePushChannelId,
                enabled,
            })
        } catch (caught) {
            setNotificationPrefs(previous)
            if (isAuthenticationError(caught)) void expireSession()
            else setNotificationToggleFailed(true)
        }
    }

    // The platform dialog renders its buttons in all caps on Android, so
    // the confirmation is our own sheet, in the same sentence case as
    // every other confirm in the app.
    function doSignOut() {
        setSignOutOpen(false)
        onClose()
        void disconnect()
    }

    return (
        <SafeAreaView
            style={{ flex: 1, backgroundColor: theme.background }}
            edges={['top', 'bottom', 'left', 'right']}>
            <View
                style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 8,
                    paddingHorizontal: 12,
                    paddingVertical: 6,
                }}>
                <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={t('common_close')}
                    onPress={onClose}
                    hitSlop={6}
                    style={({ pressed }) => ({
                        width: 48,
                        height: 48,
                        alignItems: 'center',
                        justifyContent: 'center',
                        borderRadius: RADIUS_SM,
                        opacity: pressed ? 0.6 : 1,
                    })}>
                    <SolarIcon
                        name={rtl ? 'chevronRight' : 'chevronLeft'}
                        color={theme.ink}
                        size={24}
                    />
                </Pressable>
                <Text
                    accessibilityRole="header"
                    style={{
                        color: theme.ink,
                        fontFamily: fontFor(600, locale),
                        fontSize: 20,
                    }}>
                    {t('settings_title')}
                </Text>
            </View>

            <ScrollView
                style={{ flex: 1 }}
                contentInsetAdjustmentBehavior="automatic"
                keyboardShouldPersistTaps="handled"
                contentContainerStyle={{ padding: 20, gap: 28, paddingBottom: 40 }}>
                <GroupedSection title={t('settings_section_connection')}>
                    <SettingsRow
                        label={t('server_url_label')}
                        value={connection === null ? '' : serverHostLabel(connection.serverUrl)}
                        icon={<SolarIcon name="link" color={theme.muted} size={20} />}
                    />
                    <SettingsRow
                        label={t('project_label')}
                        value={current?.name ?? ''}
                        icon={
                            current === null ? (
                                <SolarIcon name="layers" color={theme.muted} size={20} />
                            ) : (
                                <ProjectMark project={current} server={connection} size={24} />
                            )
                        }
                        onPress={() => setProjectOpen(true)}
                    />
                    <SettingsRow
                        label={t('account_label')}
                        value={connection?.userLabel ?? ''}
                        icon={<SolarIcon name="user" color={theme.muted} size={20} />}
                    />
                </GroupedSection>

                <GroupedSection title={t('settings_section_preferences')}>
                    <SettingsRow
                        label={t('language_label')}
                        value={languageNameFor(locale)}
                        onPress={() => setLanguageOpen(true)}
                    />
                    <SettingsRow
                        label={t('theme_label')}
                        value={t(appearanceLabelKey(themePreference))}
                        onPress={() => setAppearanceOpen(true)}
                    />
                </GroupedSection>

                <GroupedSection title={t('assistant_title')}>
                    <SettingsRow
                        label={say('assistant_settings_title')}
                        value={assistantState}
                        onPress={() => {
                            if (connection === null) return
                            void Linking.openURL(
                                `${connection.serverUrl}/dashboard/settings/assistant`
                            ).catch(() => undefined)
                        }}
                    />
                </GroupedSection>

                <GroupedSection title={t('notifications_title')}>
                    {pushBridge === null ||
                    (notificationData !== null && !mobileChannelPresent(notificationData)) ? (
                        <Text
                            style={{
                                color: theme.muted,
                                fontFamily: fontFor(400, locale),
                                fontSize: 14,
                                lineHeight: 20,
                                paddingHorizontal: 16,
                                paddingVertical: 14,
                                ...contentTextStyle(t('notifications_push_unavailable')),
                            }}>
                            {t('notifications_push_unavailable')}
                        </Text>
                    ) : notificationData === null ? (
                        notificationSettings.isLoading || notificationSettings.error === null ? (
                            <View style={{ paddingHorizontal: 16, paddingVertical: 14 }}>
                                <LoadingRow label={t('common_loading')} />
                            </View>
                        ) : (
                            <View style={{ paddingHorizontal: 16, paddingVertical: 14 }}>
                                <ErrorBanner
                                    message={t('notifications_load_failed')}
                                    onRetry={() => void notificationSettings.refresh()}
                                />
                            </View>
                        )
                    ) : (
                        <>
                            {mobilePreferences({
                                preferences: notificationPrefs ?? notificationData.preferences,
                                channels: notificationData.channels,
                            }).map(row => (
                                <View
                                    key={row.eventKind}
                                    style={{
                                        flexDirection: 'row',
                                        alignItems: 'center',
                                        gap: 12,
                                        minHeight: 52,
                                        paddingHorizontal: 16,
                                        paddingVertical: 8,
                                    }}>
                                    <Text
                                        style={{
                                            flex: 1,
                                            color: theme.ink,
                                            fontFamily: fontFor(400, locale),
                                            fontSize: 15,
                                        }}>
                                        {t(notificationKindLabelKey(row.eventKind))}
                                    </Text>
                                    <Switch
                                        accessibilityLabel={t(
                                            notificationKindLabelKey(row.eventKind)
                                        )}
                                        value={row.enabled}
                                        onValueChange={value =>
                                            void toggleNotification(row.eventKind, value)
                                        }
                                        trackColor={{ false: theme.border, true: theme.action }}
                                        thumbColor={theme.surface}
                                    />
                                </View>
                            ))}
                            {notificationToggleFailed ? (
                                <View style={{ paddingHorizontal: 16, paddingBottom: 14 }}>
                                    <ErrorBanner message={t('notifications_load_failed')} />
                                </View>
                            ) : null}
                        </>
                    )}
                </GroupedSection>

                <GroupedSection title={t('settings_section_session')}>
                    <SettingsRow
                        label={t('sign_out')}
                        destructive
                        onPress={() => setSignOutOpen(true)}
                    />
                </GroupedSection>
            </ScrollView>

            <BottomSheet
                visible={languageOpen}
                onClose={() => setLanguageOpen(false)}
                title={t('language_label')}>
                <LanguageOptions />
            </BottomSheet>
            <BottomSheet
                visible={appearanceOpen}
                onClose={() => setAppearanceOpen(false)}
                title={t('theme_label')}>
                <AppearanceOptions />
            </BottomSheet>
            <BottomSheet visible={signOutOpen} onClose={() => setSignOutOpen(false)}>
                <ConfirmSubject title={t('sign_out')} detail={t('sign_out_confirm')} />
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                    <ActionButton
                        label={t('sign_out')}
                        variant="destructive"
                        onPress={doSignOut}
                        style={{ flex: 1 }}
                    />
                    <ActionButton
                        label={t('common_cancel')}
                        variant="ghost"
                        onPress={() => setSignOutOpen(false)}
                    />
                </View>
            </BottomSheet>
            <BottomSheet
                visible={projectOpen}
                onClose={() => setProjectOpen(false)}
                title={t('project_label')}>
                <ProjectOptions
                    projects={projects}
                    projectId={projectId}
                    server={connection}
                    onSelect={nextProjectId => {
                        setProjectOpen(false)
                        void setProjectId(nextProjectId)
                    }}
                />
            </BottomSheet>
        </SafeAreaView>
    )
}
