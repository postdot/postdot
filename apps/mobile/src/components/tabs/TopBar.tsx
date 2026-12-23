import { useRouter } from 'expo-router'
import { useState } from 'react'
import { Pressable, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { useApp } from '../../lib/state'
import { contentTextStyle } from '../../lib/text-direction'
import { fontFor, RADIUS_SM } from '../../lib/theme'
import { SolarIcon } from '../Icon'
import { OfflineBanner } from '../OfflineBanner'
import { ProjectOptions } from '../pickers'
import { BottomSheet } from '../primitives/BottomSheet'
import { SettingsRow } from '../primitives/SettingsRow'
import { currentProject } from './tabs-logic'

const HIT = 48

/**
 * The shell header, kept quiet: the project name as one flat text button,
 * then only search and Assistant as icons. The name opens the project menu
 * (switch project when there are several, then Media and Settings), so the
 * row never crowds out the name itself. The name shrinks to fit a narrow
 * phone instead of truncating.
 */
export function TopBar() {
    const router = useRouter()
    const { locale, t, theme, projects, projectId, setProjectId } = useApp()
    const insets = useSafeAreaInsets()
    const [menuOpen, setMenuOpen] = useState(false)
    const current = currentProject(projects, projectId)
    const canSwitch = projects.length > 1
    const projectLabel = current?.name ?? t('project_label')
    const accessibilityLabel = `${t('project_label')}: ${projectLabel}`

    const identity = (
        <>
            <Text
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.7}
                style={{
                    flexShrink: 1,
                    color: theme.ink,
                    fontFamily: fontFor(600, locale),
                    fontSize: 17,
                    ...contentTextStyle(projectLabel),
                }}>
                {projectLabel}
            </Text>
            <SolarIcon name="chevronDown" color={theme.muted} size={16} />
        </>
    )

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
                        gap: 8,
                        minHeight: 52,
                        paddingHorizontal: 12,
                    }}>
                    <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={accessibilityLabel}
                        accessibilityState={{ expanded: menuOpen }}
                        onPress={() => setMenuOpen(true)}
                        style={({ pressed }) => ({
                            flexShrink: 1,
                            flexDirection: 'row',
                            alignItems: 'center',
                            gap: 10,
                            minHeight: HIT,
                            paddingHorizontal: 4,
                            borderRadius: RADIUS_SM,
                            opacity: pressed ? 0.6 : 1,
                        })}>
                        {identity}
                    </Pressable>
                    <View style={{ flex: 1 }} />
                    <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={t('search_open')}
                        onPress={() => router.push('/search')}
                        hitSlop={4}
                        style={({ pressed }) => ({
                            width: HIT,
                            height: HIT,
                            alignItems: 'center',
                            justifyContent: 'center',
                            borderRadius: RADIUS_SM,
                            opacity: pressed ? 0.6 : 1,
                        })}>
                        <SolarIcon name="magnifier" color={theme.ink} size={22} />
                    </Pressable>
                    <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={t('assistant_title')}
                        onPress={() => router.push('/assistant')}
                        hitSlop={4}
                        style={({ pressed }) => ({
                            width: HIT,
                            height: HIT,
                            alignItems: 'center',
                            justifyContent: 'center',
                            borderRadius: RADIUS_SM,
                            opacity: pressed ? 0.6 : 1,
                        })}>
                        <SolarIcon name="chat" color={theme.ink} size={22} />
                    </Pressable>
                </View>
                <OfflineBanner />
            </View>
            <BottomSheet visible={menuOpen} onClose={() => setMenuOpen(false)} title={projectLabel}>
                {canSwitch ? (
                    <ProjectOptions
                        projects={projects}
                        projectId={projectId}
                        onSelect={nextProjectId => {
                            setMenuOpen(false)
                            void setProjectId(nextProjectId)
                        }}
                    />
                ) : null}
                <View style={{ marginTop: canSwitch ? 16 : 0 }}>
                    <SettingsRow
                        icon={<SolarIcon name="gallery" color={theme.muted} size={20} />}
                        label={t('media_title')}
                        onPress={() => {
                            setMenuOpen(false)
                            router.push('/media')
                        }}
                    />
                    <SettingsRow
                        icon={<SolarIcon name="settings" color={theme.muted} size={20} />}
                        label={t('settings_title')}
                        onPress={() => {
                            setMenuOpen(false)
                            router.push('/settings')
                        }}
                    />
                </View>
            </BottomSheet>
        </>
    )
}
