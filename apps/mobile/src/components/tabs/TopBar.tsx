import { useRouter } from 'expo-router'
import { useState } from 'react'
import { Pressable, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { useApp } from '../../lib/state'
import { fontFor } from '../../lib/theme'
import { SolarIcon } from '../Icon'
import { ProjectOptions } from '../pickers'
import { BottomSheet } from '../primitives/BottomSheet'
import { currentProject } from './tabs-logic'

/**
 * Clean native top bar for the tab shell: a project switcher pill on
 * the left that opens the switcher sheet, and a settings button on
 * the right into the root stack (so the tab bar hides there). Owns
 * the top safe-area inset for every tab screen below it.
 */
export function TopBar() {
    const router = useRouter()
    const { t, theme, projects, projectId, setProjectId } = useApp()
    const insets = useSafeAreaInsets()
    const [switcherOpen, setSwitcherOpen] = useState(false)
    const current = currentProject(projects, projectId)
    // With one project there is nothing to switch to: the pill is a
    // static label, no chevron and no dead-end sheet.
    const canSwitch = projects.length > 1

    return (
        <>
            <View
                style={{
                    backgroundColor: theme.background,
                    borderBottomWidth: 1,
                    borderBottomColor: theme.border,
                    paddingTop: insets.top,
                }}>
                <View
                    style={{
                        flexDirection: 'row',
                        alignItems: 'center',
                        gap: 12,
                        minHeight: 60,
                        paddingHorizontal: 16,
                    }}>
                    {canSwitch ? (
                        <Pressable
                            accessibilityRole="button"
                            accessibilityLabel={`${t('project_label')}: ${current?.name ?? ''}`}
                            accessibilityState={{ expanded: switcherOpen }}
                            onPress={() => setSwitcherOpen(true)}
                            style={({ pressed }) => ({
                                flexDirection: 'row',
                                alignItems: 'center',
                                gap: 8,
                                minHeight: 48,
                                maxWidth: '70%',
                                paddingHorizontal: 16,
                                borderRadius: 999,
                                borderCurve: 'continuous',
                                backgroundColor: pressed ? theme.selected : theme.recessed,
                            })}>
                            <SolarIcon name="layers" color={theme.foreground} size={18} />
                            <Text
                                numberOfLines={1}
                                style={{
                                    color: theme.foreground,
                                    fontFamily: fontFor(600),
                                    fontSize: 16,
                                }}>
                                {current?.name ?? t('project_label')}
                            </Text>
                            <SolarIcon name="chevronDown" color={theme.mutedForeground} size={16} />
                        </Pressable>
                    ) : (
                        <View
                            accessibilityLabel={`${t('project_label')}: ${current?.name ?? ''}`}
                            style={{
                                flexDirection: 'row',
                                alignItems: 'center',
                                gap: 8,
                                minHeight: 48,
                                maxWidth: '70%',
                                paddingHorizontal: 16,
                                borderRadius: 999,
                                borderCurve: 'continuous',
                                backgroundColor: theme.recessed,
                            }}>
                            <SolarIcon name="layers" color={theme.foreground} size={18} />
                            <Text
                                numberOfLines={1}
                                style={{
                                    color: theme.foreground,
                                    fontFamily: fontFor(600),
                                    fontSize: 16,
                                }}>
                                {current?.name ?? t('project_label')}
                            </Text>
                        </View>
                    )}
                    <View style={{ flex: 1 }} />
                    <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={t('settings_title')}
                        onPress={() => router.push('/settings')}
                        hitSlop={6}
                        style={({ pressed }) => ({
                            width: 48,
                            height: 48,
                            alignItems: 'center',
                            justifyContent: 'center',
                            borderRadius: 999,
                            opacity: pressed ? 0.6 : 1,
                        })}>
                        <SolarIcon name="settings" color={theme.foreground} size={22} />
                    </Pressable>
                </View>
            </View>
            <BottomSheet
                visible={switcherOpen}
                onClose={() => setSwitcherOpen(false)}
                title={t('project_label')}>
                <ProjectOptions
                    projects={projects}
                    projectId={projectId}
                    onSelect={nextProjectId => {
                        setSwitcherOpen(false)
                        void setProjectId(nextProjectId)
                    }}
                />
            </BottomSheet>
        </>
    )
}
