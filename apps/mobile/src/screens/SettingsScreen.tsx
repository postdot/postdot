import { useState } from 'react'
import { Pressable, ScrollView, Text, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'

import { SolarIcon } from '../components/Icon'
import { AppearanceOptions, LanguageOptions, ProjectOptions } from '../components/pickers'
import { ActionButton } from '../components/primitives/ActionButton'
import { BottomSheet } from '../components/primitives/BottomSheet'
import { GroupedSection } from '../components/primitives/GroupedSection'
import { SettingsRow } from '../components/primitives/SettingsRow'
import { currentProject, serverHostLabel } from '../components/tabs/tabs-logic'
import { ConfirmSubject } from '../components/ui'
import { appearanceLabelKey, languageNameFor } from '../lib/pickers'
import { useApp } from '../lib/state'
import { fontFor, RADIUS_SM } from '../lib/theme'

/**
 * Installation, account, language, appearance and project settings
 * as native grouped sections. Rendered as a stack route so the
 * Android back button and deep links reach it the same way as every
 * other screen.
 */
export function SettingsScreen({ onClose }: { readonly onClose: () => void }) {
    const {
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
    } = useApp()
    const [languageOpen, setLanguageOpen] = useState(false)
    const [appearanceOpen, setAppearanceOpen] = useState(false)
    const [projectOpen, setProjectOpen] = useState(false)
    const [signOutOpen, setSignOutOpen] = useState(false)
    const current = currentProject(projects, projectId)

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
                        icon={<SolarIcon name="layers" color={theme.muted} size={20} />}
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
                    onSelect={nextProjectId => {
                        setProjectOpen(false)
                        void setProjectId(nextProjectId)
                    }}
                />
            </BottomSheet>
        </SafeAreaView>
    )
}
