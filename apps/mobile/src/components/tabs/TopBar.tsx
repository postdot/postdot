import { useRouter } from 'expo-router'
import { Pressable, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { botCalls, newBotLabel, yourBotsLabel } from '../../lib/bots'
import { formatList } from '../../lib/list-format'
import { attentionCount, projectMenuGroups, readProjectsHome } from '../../lib/project-overviews'
import { queryKeys } from '../../lib/query-cache'
import { useApp } from '../../lib/state'
import { contentTextStyle } from '../../lib/text-direction'
import { circle, fontFor, RADIUS } from '../../lib/theme'
import { useCachedQuery } from '../../lib/use-query'
import { CallMark } from '../bots/BotList'
import { openBot } from '../bots/open-bot'
import { useBots } from '../bots/use-bots'
import { ProjectMark } from '../brand/ProjectMark'
import { SolarIcon } from '../Icon'
import { OfflineBanner } from '../OfflineBanner'
import { Menu } from '../primitives/Menu'
import { botPicture, placePicture, type MenuItem } from '../primitives/menu-types'
import { Edge } from './Edge'
import { currentProject } from './tabs-logic'
import { useNotices } from './use-notices'

const HIT = 48

/**
 * The Assistant, one tap away. Somebody who has bots finds them beside it, by their faces, with
 * how much waits at each.
 */
function TalkKey() {
    const router = useRouter()
    const { say, t, theme, locale } = useApp()
    const bots = useBots().data?.dots ?? []
    const calls = bots.some(botCalls)
    const face = (
        <>
            <SolarIcon name="bot" color={theme.ink} size={22} />
            {calls ? (
                <View style={{ position: 'absolute', top: 10, end: 9 }}>
                    <CallMark />
                </View>
            ) : null}
        </>
    )
    const box = {
        width: HIT,
        height: HIT,
        alignItems: 'center',
        justifyContent: 'center',
        borderRadius: RADIUS,
    } as const
    if (bots.length === 0)
        return (
            <Pressable
                accessibilityRole="button"
                accessibilityLabel={t('assistant_title')}
                onPress={() => router.push('/assistant')}
                hitSlop={4}
                style={({ pressed }) => ({ ...box, opacity: pressed ? 0.6 : 1 })}>
                {face}
            </Pressable>
        )
    return (
        <Menu
            label={formatList(locale, [
                t('assistant_title'),
                calls ? say('dot_state_unread_label') : yourBotsLabel(say),
            ])}
            style={box}
            groups={[
                [
                    {
                        id: 'assistant',
                        icon: 'bot',
                        label: t('assistant_title'),
                        onPress: () => router.push('/assistant'),
                    },
                    ...bots.map(bot => ({
                        id: bot.id,
                        label: bot.name,
                        picture: botPicture(bot),
                        count: (bot.unread?.count ?? 0) + bot.waitingCards,
                        onPress: () => openBot(router, bot),
                    })),
                ],
                [
                    {
                        id: 'new',
                        icon: 'plus',
                        label: newBotLabel(say),
                        onPress: () => router.push('/bots/new'),
                    },
                ],
            ]}>
            {face}
        </Menu>
    )
}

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
    const calling = (useBots().data?.dots ?? []).filter(botCalls).length
    const unread = (useNotices().data?.unreadCount ?? 0) + calling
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
                    <TalkKey />
                </View>
                <OfflineBanner />
                <Edge side="bottom" />
            </View>
        </>
    )
}
