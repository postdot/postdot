import { Pressable, ScrollView, Text, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'

import { SolarIcon } from '../components/Icon'
import { AppButton, MutedText, Segmented } from '../components/ui'
import type { MobileLocale } from '../lib/i18n'
import { useApp, type ThemePreference } from '../lib/state'
import { fontFor } from '../lib/theme'

/**
 * Installation, account, language, appearance and project settings.
 * Rendered as a stack route so the Android back button and deep links
 * reach it the same way as every other screen.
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
        setLocale,
        themePreference,
        setThemePreference,
    } = useApp()
    const serverHost = connection === null ? '' : connection.serverUrl.replace(/^https?:\/\//, '')

    return (
        <SafeAreaView
            style={{ flex: 1, backgroundColor: theme.background }}
            edges={['top', 'bottom', 'left', 'right']}>
            <ScrollView contentContainerStyle={{ padding: 16, gap: 16, paddingBottom: 32 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                    <Text
                        style={{
                            flex: 1,
                            color: theme.foreground,
                            fontFamily: fontFor(600),
                            fontSize: 20,
                        }}>
                        {t('settings_title')}
                    </Text>
                    <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={t('common_close')}
                        onPress={onClose}
                        hitSlop={8}>
                        <SolarIcon name="close" color={theme.foreground} size={24} />
                    </Pressable>
                </View>
                <View style={{ gap: 8 }}>
                    <Text
                        style={{
                            color: theme.foreground,
                            fontFamily: fontFor(500),
                            fontSize: 14,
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
                </View>
                <View style={{ gap: 8 }}>
                    <Text
                        style={{
                            color: theme.foreground,
                            fontFamily: fontFor(500),
                            fontSize: 14,
                        }}>
                        {t('theme_label')}
                    </Text>
                    <Segmented<ThemePreference>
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
                <View style={{ gap: 8 }}>
                    <Text
                        style={{
                            color: theme.foreground,
                            fontFamily: fontFor(500),
                            fontSize: 14,
                        }}>
                        {t('project_label')}
                    </Text>
                    {projects.map(project => {
                        const selected = project.id === projectId
                        return (
                            <Pressable
                                key={project.id}
                                accessibilityRole="button"
                                accessibilityLabel={project.name}
                                accessibilityState={{ selected }}
                                onPress={() => void setProjectId(project.id)}
                                style={{
                                    flexDirection: 'row',
                                    alignItems: 'center',
                                    gap: 10,
                                    minHeight: 44,
                                    paddingHorizontal: 12,
                                    borderRadius: 3,
                                    borderWidth: 1,
                                    borderColor: theme.border,
                                    backgroundColor: selected ? theme.selected : theme.raised,
                                }}>
                                <Text
                                    style={{
                                        flex: 1,
                                        color: theme.foreground,
                                        fontFamily: fontFor(),
                                        fontSize: 15,
                                    }}>
                                    {project.name}
                                </Text>
                                {selected ? (
                                    <SolarIcon name="check" color={theme.foreground} size={18} />
                                ) : null}
                            </Pressable>
                        )
                    })}
                </View>
                <MutedText>{`${connection?.userLabel ?? ''} · ${serverHost}`}</MutedText>
                <AppButton
                    label={t('sign_out')}
                    variant="secondary"
                    onPress={() => {
                        onClose()
                        void disconnect()
                    }}
                />
                <AppButton
                    label={t('switch_server')}
                    variant="quiet"
                    onPress={() => {
                        onClose()
                        void disconnect()
                    }}
                />
            </ScrollView>
        </SafeAreaView>
    )
}
