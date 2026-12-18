import { useRouter } from 'expo-router'
import { useState } from 'react'
import { Pressable, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { useApp } from '../../lib/state'
import { fontFor, RADIUS_SM } from '../../lib/theme'
import { PostdotLogo } from '../brand/PostdotLogo'
import { SolarIcon } from '../Icon'
import { ProjectOptions } from '../pickers'
import { BottomSheet } from '../primitives/BottomSheet'
import { currentProject } from './tabs-logic'

const HIT = 48

/**
 * The shell header: the mark, then the project in its own words, as one
 * flat row on the page surface. No container, no capsule — the mark and the
 * name are the identity, and the chevron only appears when another project
 * exists to switch to. The settings control opens the root stack, where the
 * tab bar hides.
 */
export function TopBar() {
    const router = useRouter()
    const { locale, t, theme, projects, projectId, setProjectId } = useApp()
    const insets = useSafeAreaInsets()
    const [switcherOpen, setSwitcherOpen] = useState(false)
    const current = currentProject(projects, projectId)
    const canSwitch = projects.length > 1
    const projectLabel = current?.name ?? t('project_label')
    const accessibilityLabel = `${t('project_label')}: ${projectLabel}`

    const identity = (
        <>
            <PostdotLogo size={22} color={theme.ink} />
            <Text
                numberOfLines={1}
                style={{
                    flexShrink: 1,
                    color: theme.ink,
                    fontFamily: fontFor(600, locale),
                    fontSize: 17,
                }}>
                {projectLabel}
            </Text>
            {canSwitch ? <SolarIcon name="chevronDown" color={theme.muted} size={16} /> : null}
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
                        accessibilityState={{ expanded: switcherOpen }}
                        onPress={() => setSwitcherOpen(true)}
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
                    <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={t('media_title')}
                        onPress={() => router.push('/media')}
                        hitSlop={4}
                        style={({ pressed }) => ({
                            width: HIT,
                            height: HIT,
                            alignItems: 'center',
                            justifyContent: 'center',
                            borderRadius: RADIUS_SM,
                            opacity: pressed ? 0.6 : 1,
                        })}>
                        <SolarIcon name="gallery" color={theme.ink} size={22} />
                    </Pressable>
                    <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={t('settings_title')}
                        onPress={() => router.push('/settings')}
                        hitSlop={4}
                        style={({ pressed }) => ({
                            width: HIT,
                            height: HIT,
                            alignItems: 'center',
                            justifyContent: 'center',
                            borderRadius: RADIUS_SM,
                            opacity: pressed ? 0.6 : 1,
                        })}>
                        <SolarIcon name="settings" color={theme.ink} size={22} />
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
