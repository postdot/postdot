import { useRouter } from 'expo-router'
import { useState } from 'react'
import { Pressable, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { useApp } from '../../lib/state'
import { contentTextStyle } from '../../lib/text-direction'
import { fontFor, RADIUS_SM } from '../../lib/theme'
import { ProjectMark } from '../brand/ProjectMark'
import { SolarIcon } from '../Icon'
import { OfflineBanner } from '../OfflineBanner'
import { ProjectOptions } from '../pickers'
import { BottomSheet } from '../primitives/BottomSheet'
import { Edge } from './Edge'
import { currentProject } from './tabs-logic'
import { useNotices } from './use-notices'

const HIT = 48

/**
 * The shell header, kept quiet: the project's name, which opens the choice of
 * project when there is one to make, then search and the assistant. The name
 * shrinks to fit a narrow phone instead of truncating.
 */
export function TopBar() {
    const router = useRouter()
    const { locale, say, t, theme, projects, projectId, connection, setProjectId } = useApp()
    const insets = useSafeAreaInsets()
    const unread = useNotices().data?.unreadCount ?? 0
    const [menuOpen, setMenuOpen] = useState(false)
    const current = currentProject(projects, projectId)
    const canSwitch = projects.length > 1
    const projectLabel = current?.name ?? t('project_label')
    const accessibilityLabel = `${t('project_label')}: ${projectLabel}`

    const identity = (
        <>
            {current === null ? null : (
                <ProjectMark project={current} server={connection} size={26} />
            )}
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
            {canSwitch ? <SolarIcon name="chevronDown" color={theme.muted} size={16} /> : null}
        </>
    )

    return (
        <>
            <View
                style={{
                    backgroundColor: theme.background,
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
                        accessibilityState={{ expanded: menuOpen, disabled: !canSwitch }}
                        disabled={!canSwitch}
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
                        accessibilityLabel={
                            unread === 0
                                ? say('notifications_open')
                                : say('notifications_open_unread', { count: unread })
                        }
                        onPress={() => router.push('/notifications')}
                        hitSlop={4}
                        style={({ pressed }) => ({
                            width: HIT,
                            height: HIT,
                            alignItems: 'center',
                            justifyContent: 'center',
                            borderRadius: RADIUS_SM,
                            opacity: pressed ? 0.6 : 1,
                        })}>
                        <SolarIcon name="bell" color={theme.ink} size={22} />
                        {unread === 0 ? null : (
                            <View
                                style={{
                                    position: 'absolute',
                                    top: 11,
                                    end: 11,
                                    width: 10,
                                    height: 10,
                                    borderRadius: 5,
                                    borderWidth: 2,
                                    borderColor: theme.background,
                                    backgroundColor: theme.attention,
                                }}
                            />
                        )}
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
                        <SolarIcon name="chatRound" color={theme.ink} size={22} />
                    </Pressable>
                </View>
                <OfflineBanner />
                <Edge side="bottom" />
            </View>
            <BottomSheet
                visible={menuOpen}
                onClose={() => setMenuOpen(false)}
                title={t('project_label')}>
                <ProjectOptions
                    projects={projects}
                    projectId={projectId}
                    server={connection}
                    onSelect={nextProjectId => {
                        setMenuOpen(false)
                        void setProjectId(nextProjectId)
                    }}
                />
            </BottomSheet>
        </>
    )
}
