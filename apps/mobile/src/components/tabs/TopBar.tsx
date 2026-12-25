import { useRouter } from 'expo-router'
import { Pressable, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { attentionCount, projectMenuGroups, readProjectsHome } from '../../lib/project-overviews'
import { queryKeys } from '../../lib/query-cache'
import { useApp } from '../../lib/state'
import { contentTextStyle } from '../../lib/text-direction'
import { circle, fontFor, RADIUS } from '../../lib/theme'
import { useCachedQuery } from '../../lib/use-query'
import { ProjectMark } from '../brand/ProjectMark'
import { SolarIcon } from '../Icon'
import { OfflineBanner } from '../OfflineBanner'
import { Menu } from '../primitives/Menu'
import { placePicture, type MenuItem } from '../primitives/menu-types'
import { Edge } from './Edge'
import { currentProject } from './tabs-logic'
import { useNotices } from './use-notices'

const HIT = 48

/**
 * The shell header, kept quiet: the project's name, which opens the choice of
 * project when there is one to make, then search and the assistant. The name
 * shrinks to fit a narrow phone instead of truncating.
 */
export function TopBar({ onSearch }: { readonly onSearch: () => void }) {
    const router = useRouter()
    const { locale, say, t, theme, projects, projectId, connection, client, setProjectId } =
        useApp()
    const insets = useSafeAreaInsets()
    const unread = useNotices().data?.unreadCount ?? 0
    const current = currentProject(projects, projectId)
    // The page of all projects is also where one is made.
    const canSwitch = projects.length > 0
    const projectLabel = current?.name ?? t('project_label')
    const accessibilityLabel = `${t('project_label')}: ${projectLabel}`

    // What waits in each project, from the page of all projects.
    const home = useCachedQuery(
        client === null || projects.length < 2 ? null : queryKeys.projectsHome(),
        async signal => (client === null ? null : readProjectsHome(client, signal))
    ).data
    const groups = [
        ...projectMenuGroups(projects, home ?? null, say('nav_no_client_label')).map(
            ({ id, title, projects: found }): readonly MenuItem[] => [
                ...(title === null ? [] : [{ id, label: title, heading: true }]),
                ...found.map(project => {
                    const overview = home?.overviews.get(project.id)
                    return {
                        id: project.id,
                        label: project.name,
                        picture: placePicture(project),
                        ...(overview === undefined ? {} : { count: attentionCount(overview) }),
                        selected: project.id === projectId,
                        onPress: () => void setProjectId(project.id),
                    }
                }),
            ]
        ),
        [
            ...(current === null
                ? []
                : [
                      {
                          id: 'project-settings',
                          icon: 'settings' as const,
                          label: say('nav_project_configuration'),
                          onPress: () => router.push('/project-settings'),
                      },
                  ]),
            {
                id: 'every-project',
                icon: 'layers' as const,
                label: say('nav_all_projects'),
                onPress: () => router.push('/projects'),
            },
        ],
    ]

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
                    <View style={{ flexShrink: 1 }}>
                        <Menu
                            label={accessibilityLabel}
                            disabled={!canSwitch}
                            groups={groups}
                            style={{
                                flexDirection: 'row',
                                alignItems: 'center',
                                gap: 10,
                                minHeight: HIT,
                                paddingHorizontal: 4,
                                borderRadius: RADIUS,
                            }}>
                            {identity}
                        </Menu>
                    </View>
                    <View style={{ flex: 1 }} />
                    <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={t('search_open')}
                        onPress={onSearch}
                        hitSlop={4}
                        style={({ pressed }) => ({
                            width: HIT,
                            height: HIT,
                            alignItems: 'center',
                            justifyContent: 'center',
                            borderRadius: RADIUS,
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
                            borderRadius: RADIUS,
                            opacity: pressed ? 0.6 : 1,
                        })}>
                        <SolarIcon name="bell" color={theme.ink} size={22} />
                        {unread === 0 ? null : (
                            <View
                                style={{
                                    position: 'absolute',
                                    top: 9,
                                    end: 9,
                                    padding: 1.5,
                                    borderRadius: circle(15),
                                    backgroundColor: theme.background,
                                }}>
                                <View
                                    style={{
                                        width: 12,
                                        height: 12,
                                        borderRadius: circle(12),
                                        borderWidth: 1.5,
                                        borderColor: theme.highlightRing,
                                        backgroundColor: theme.highlight,
                                    }}
                                />
                            </View>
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
                            borderRadius: RADIUS,
                            opacity: pressed ? 0.6 : 1,
                        })}>
                        <SolarIcon name="bot" color={theme.ink} size={22} />
                    </Pressable>
                </View>
                <OfflineBanner />
                <Edge side="bottom" />
            </View>
        </>
    )
}
