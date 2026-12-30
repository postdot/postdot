import { useRouter } from 'expo-router'
import { useCallback, useState } from 'react'
import { Pressable, Text, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'

import { HelpBlock } from '../components/account/HelpBlock'
import { SecurityBlock } from '../components/account/SecurityBlock'
import { WritingHelpBlock } from '../components/account/WritingHelpBlock'
import { ProjectMark } from '../components/brand/ProjectMark'
import { SolarIcon } from '../components/Icon'
import { LanguageOptions } from '../components/pickers'
import { BottomSheet } from '../components/primitives/BottomSheet'
import { GroupedSection } from '../components/primitives/GroupedSection'
import { placePicture } from '../components/primitives/menu-types'
import { MenuRow } from '../components/primitives/MenuRow'
import { PageScroll } from '../components/primitives/PageScroll'
import { SettingsRow } from '../components/primitives/SettingsRow'
import { currentProject, serverHostLabel } from '../components/tabs/tabs-logic'
import { listAssistantModelChoices, readInstallationAccess } from '../lib/api'
import { askBefore } from '../lib/ask'
import { formatList } from '../lib/list-format'
import { appearanceLabelKey, appearanceValues, languageNameFor } from '../lib/pickers'
import { queryKeys } from '../lib/query-cache'
import { useApp } from '../lib/state'
import { fontFor, RADIUS } from '../lib/theme'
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
        projectId,
        projects,
        disconnect,
        setProjectId,
        locale,
        rtl,
        themePreference,
        setThemePreference,
    } = useApp()
    const router = useRouter()
    const [languageOpen, setLanguageOpen] = useState(false)
    const current = currentProject(projects, projectId)

    // What the assistant runs on: the row says whether it is set up, and opens its settings.
    const loadAssistant = useCallback(
        (signal: AbortSignal) =>
            connection === null
                ? Promise.resolve(null)
                : listAssistantModelChoices(connection, signal),
        [connection]
    )
    const assistant = useCachedQuery(queryKeys.assistantModels(), loadAssistant)
    const access = useCachedQuery(connection === null ? null : queryKeys.access(), signal =>
        readInstallationAccess(connection!, signal)
    )
    const isAdministrator = access.data?.isAdmin === true
    const assistantState =
        assistant.data === undefined
            ? ''
            : assistant.data === null || assistant.data.length === 0
              ? t('assistant_not_configured_title')
              : formatList(
                    locale,
                    assistant.data.map(({ label }) => label)
                )

    function doSignOut() {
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
                        borderRadius: RADIUS,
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

            <PageScroll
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
                    <MenuRow
                        label={t('project_label')}
                        value={current?.name ?? ''}
                        icon={
                            current === null ? (
                                <SolarIcon name="layers" color={theme.muted} size={20} />
                            ) : (
                                <ProjectMark project={current} server={connection} size={24} />
                            )
                        }
                        groups={[
                            projects.map(project => ({
                                id: project.id,
                                label: project.name,
                                picture: placePicture(project),
                                selected: project.id === projectId,
                                onPress: () => void setProjectId(project.id),
                            })),
                        ]}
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
                    <MenuRow
                        label={t('theme_label')}
                        value={t(appearanceLabelKey(themePreference))}
                        groups={[
                            appearanceValues.map(value => ({
                                id: value,
                                label: t(appearanceLabelKey(value)),
                                selected: value === themePreference,
                                onPress: () => setThemePreference(value),
                            })),
                        ]}
                    />
                </GroupedSection>

                <GroupedSection title={t('assistant_title')}>
                    {isAdministrator ? (
                        <SettingsRow
                            label={say('assistant_title')}
                            value={assistantState}
                            onPress={() => router.push('/assistant/settings')}
                        />
                    ) : null}
                    <SettingsRow
                        label={say('nav_preferences_assistant_memory')}
                        onPress={() => router.push('/assistant/memory')}
                    />
                    <SettingsRow
                        label={say('nav_preferences_assistant_permissions')}
                        onPress={() => router.push('/assistant/permissions')}
                    />
                </GroupedSection>

                <WritingHelpBlock />

                <GroupedSection title={t('notifications_title')}>
                    <SettingsRow
                        icon={<SolarIcon name="bell" color={theme.muted} size={20} />}
                        label={say('notifications_preferences')}
                        onPress={() => router.push('/notification-settings')}
                    />
                </GroupedSection>

                <SecurityBlock />

                <GroupedSection>
                    <SettingsRow
                        icon={<SolarIcon name="bot" color={theme.muted} size={20} />}
                        label={formatList(locale, [
                            say('api_keys_title'),
                            say('oauth_grants_title'),
                        ])}
                        onPress={() => router.push('/api-keys')}
                    />
                </GroupedSection>

                {isAdministrator ? (
                    <GroupedSection>
                        <SettingsRow
                            icon={<SolarIcon name="settings" color={theme.muted} size={20} />}
                            label={say('nav_installation')}
                            onPress={() => router.push('/installation')}
                        />
                    </GroupedSection>
                ) : null}

                <HelpBlock />

                <GroupedSection title={t('settings_section_session')}>
                    <SettingsRow
                        label={t('sign_out')}
                        destructive
                        onPress={() =>
                            askBefore(
                                {
                                    title: t('sign_out'),
                                    detail: t('sign_out_confirm'),
                                    yes: t('sign_out'),
                                    no: t('common_cancel'),
                                },
                                () => doSignOut()
                            )
                        }
                    />
                </GroupedSection>
            </PageScroll>

            <BottomSheet
                visible={languageOpen}
                onClose={() => setLanguageOpen(false)}
                title={t('language_label')}>
                <LanguageOptions />
            </BottomSheet>
        </SafeAreaView>
    )
}
