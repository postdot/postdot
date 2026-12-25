import type { Project } from '@postdot/client'
import { useRouter } from 'expo-router'
import { useState } from 'react'
import { Pressable, RefreshControl, ScrollView, Text, View } from 'react-native'

import { ProjectMark } from '../components/brand/ProjectMark'
import { SolarIcon } from '../components/Icon'
import { Page } from '../components/PageState'
import { GroupedSection } from '../components/primitives/GroupedSection'
import { placePicture } from '../components/primitives/menu-types'
import { MenuRow } from '../components/primitives/MenuRow'
import { ArchiveBlock } from '../components/project/LifecycleBlock'
import { showToast } from '../components/Toast'
import { EmptyState, MutedText } from '../components/ui'
import { isAuthenticationError } from '../lib/api'
import { askName } from '../lib/ask'
import { formatScheduledDateTime } from '../lib/dates'
import { listSeparator } from '../lib/list-format'
import {
    attentionCount,
    createProject,
    EVERY_CLIENT,
    NO_CLIENT,
    projectsByWorkspace,
    readProjectsHome,
    type ProjectOverview,
    type ProjectsHome,
} from '../lib/project-overviews'
import { queryKeys } from '../lib/query-cache'
import { useApp } from '../lib/state'
import { contentTextStyle } from '../lib/text-direction'
import { fontFor } from '../lib/theme'
import { useCachedQuery } from '../lib/use-query'

/** Every project at once: what goes out next, what went out, and which one needs somebody. */
export function ProjectsScreen({ onClose }: { readonly onClose: () => void }) {
    const {
        say,
        t,
        theme,
        locale,
        client,
        projects,
        projectId,
        setProjectId,
        renewProjects,
        expireSession,
    } = useApp()
    const router = useRouter()
    const [clientId, setClientId] = useState(EVERY_CLIENT)
    const [busy, setBusy] = useState(false)
    const query = useCachedQuery(queryKeys.projectsHome(), async signal =>
        client === null ? null : readProjectsHome(client, signal)
    )

    function open(id: string) {
        void setProjectId(id)
        router.dismissTo('/')
    }

    function askForProject(workspaceId: string | undefined) {
        askName(
            {
                title: say('nav_create_project'),
                value: '',
                placeholder: say('nav_project_name'),
                maxLength: 120,
                yes: say('nav_create_project'),
                no: t('common_cancel'),
            },
            name => {
                if (client === null || busy) return
                setBusy(true)
                createProject(client, {
                    name,
                    // Where the person is: a project's times are read on its own clock.
                    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
                    ...(workspaceId === undefined ? {} : { workspaceId }),
                })
                    .then(async id => {
                        await renewProjects()
                        open(id)
                    })
                    .catch(caught => {
                        if (isAuthenticationError(caught)) void expireSession()
                        else showToast(t('pub_action_failed'))
                    })
                    .finally(() => setBusy(false))
            }
        )
    }

    const workspaces = query.data?.workspaces ?? []
    const label = say('nav_create_project')
    return (
        <Page
            title={say('nav_all_projects')}
            onClose={onClose}
            query={query}
            action={
                workspaces.length > 1
                    ? {
                          icon: 'plus',
                          label,
                          groups: [
                              workspaces.map(workspace => ({
                                  id: workspace.id,
                                  label: workspace.name,
                                  picture: placePicture(workspace),
                                  onPress: () => askForProject(workspace.id),
                              })),
                          ],
                      }
                    : {
                          icon: 'plus',
                          label,
                          onPress: () => askForProject(workspaces[0]?.id),
                      }
            }>
            {home => {
                const groups = projectsByWorkspace(projects, home.workspaces, clientId)
                return (
                    <ScrollView
                        contentContainerStyle={{
                            gap: 20,
                            paddingHorizontal: 16,
                            paddingTop: 4,
                            paddingBottom: 48,
                        }}
                        refreshControl={
                            <RefreshControl
                                refreshing={query.isRefreshing}
                                onRefresh={() =>
                                    void Promise.all([query.refresh(), renewProjects()])
                                }
                                tintColor={theme.action}
                            />
                        }>
                        {projects.length === 0 ? null : (
                            <MutedText style={{ paddingHorizontal: 4 }}>
                                {summaryOf(
                                    groups.flatMap(group => group.projects),
                                    home
                                )}
                            </MutedText>
                        )}
                        {home.clients.length > 0 ? (
                            <GroupedSection>
                                <MenuRow
                                    label={say('clients_filter_label')}
                                    value={
                                        clientId === EVERY_CLIENT
                                            ? say('nav_all_clients_label')
                                            : (home.clients.find(({ id }) => id === clientId)
                                                  ?.name ?? say('nav_no_client_label'))
                                    }
                                    groups={[
                                        [
                                            {
                                                id: EVERY_CLIENT,
                                                name: say('nav_all_clients_label'),
                                            },
                                            { id: NO_CLIENT, name: say('nav_no_client_label') },
                                        ],
                                        home.clients,
                                    ].map(choices =>
                                        choices.map(choice => ({
                                            id: choice.id,
                                            label: choice.name,
                                            ...(choice.id !== EVERY_CLIENT &&
                                            choice.id !== NO_CLIENT
                                                ? { picture: placePicture(choice) }
                                                : {}),
                                            selected: choice.id === clientId,
                                            onPress: () => setClientId(choice.id),
                                        }))
                                    )}
                                />
                            </GroupedSection>
                        ) : null}
                        {projects.length === 0 ? (
                            <EmptyState
                                icon="folder"
                                title={say('nav_create_project')}
                                description={say('overview_create_first_project_description')}
                            />
                        ) : null}
                        {groups.map(({ place, projects: found }) => (
                            <GroupedSection
                                key={place?.id ?? 'guest'}
                                {...(home.workspaces.length > 1 && place !== null
                                    ? { title: place.name }
                                    : {})}>
                                {found.map(project => (
                                    <ProjectRow
                                        key={project.id}
                                        project={project}
                                        overview={home.overviews.get(project.id)}
                                        current={project.id === projectId}
                                        onPress={() => open(project.id)}
                                    />
                                ))}
                            </GroupedSection>
                        ))}
                        <ArchiveBlock kind="project" current={projectId ?? ''} />
                    </ScrollView>
                )
            }}
        </Page>
    )

    function summaryOf(shown: readonly Project[], home: ProjectsHome): string {
        const overviews = shown.flatMap(({ id }) => home.overviews.get(id) ?? [])
        const published = overviews.reduce((all, one) => all + one.publishedLast7DaysCount, 0)
        const attention = overviews.reduce((all, one) => all + attentionCount(one), 0)
        return [
            say('projects_home_summary_projects', { count: shown.length }),
            ...(published === 0
                ? []
                : [say('projects_home_summary_published_week', { count: published })]),
            attention === 0
                ? say('projects_home_summary_attention_clear')
                : say('projects_home_summary_attention', { count: attention }),
        ].join(listSeparator(locale))
    }
}

function ProjectRow({
    project,
    overview,
    current,
    onPress,
}: {
    readonly project: Project
    readonly overview: ProjectOverview | undefined
    readonly current: boolean
    readonly onPress: () => void
}) {
    const { say, theme, locale, connection } = useApp()
    const next = overview?.nextScheduled ?? null
    const last = overview?.lastPublished ?? null
    const failed = overview === undefined ? 0 : overview.failedCount
    const waits =
        overview === undefined
            ? []
            : [
                  ...(failed > 0 ? [say('projects_home_failed_count', { count: failed })] : []),
                  ...(overview.uncertainCount > 0
                      ? [
                            say('projects_home_uncertain_count', {
                                count: overview.uncertainCount,
                            }),
                        ]
                      : []),
                  ...(overview.needsReviewCount > 0
                      ? [
                            say('projects_home_review_count', {
                                count: overview.needsReviewCount,
                            }),
                        ]
                      : []),
                  ...(overview.pendingApprovalsCount > 0
                      ? [
                            say('projects_home_approvals_count', {
                                count: overview.pendingApprovalsCount,
                            }),
                        ]
                      : []),
                  ...(overview.reconnectChannelCount > 0
                      ? [
                            say('projects_home_reconnect_count', {
                                count: overview.reconnectChannelCount,
                            }),
                        ]
                      : []),
              ]
    const line = (text: string, color: string) => (
        <Text
            numberOfLines={1}
            style={{
                color,
                fontFamily: fontFor(400, locale),
                fontSize: 13,
                lineHeight: 18,
            }}>
            {text}
        </Text>
    )
    const when = (at: number) =>
        formatScheduledDateTime(
            locale,
            at,
            overview?.timeZone ?? 'UTC',
            overview?.timeZone ?? 'UTC'
        )
    return (
        <Pressable
            accessibilityRole="button"
            accessibilityState={{ selected: current }}
            onPress={onPress}
            style={({ pressed }) => ({
                flexDirection: 'row',
                alignItems: 'center',
                gap: 12,
                minHeight: 72,
                paddingHorizontal: 16,
                paddingVertical: 12,
                backgroundColor: pressed ? theme.recessed : 'transparent',
            })}>
            <ProjectMark project={project} server={connection} size={40} />
            <View style={{ flex: 1, gap: 2 }}>
                <Text
                    numberOfLines={1}
                    style={{
                        color: theme.ink,
                        fontFamily: fontFor(500, locale),
                        fontSize: 16,
                        ...contentTextStyle(project.name),
                    }}>
                    {project.name}
                </Text>
                {line(
                    next === null
                        ? say('projects_home_nothing_scheduled')
                        : `${say('projects_home_next_label')}: ${[
                              when(next.scheduledAt),
                              next.title ?? next.channelName,
                          ].join(listSeparator(locale))}`,
                    theme.muted
                )}
                {last === null
                    ? null
                    : line(
                          `${say('projects_home_last_label')}: ${when(last.publishedAt)}`,
                          theme.muted
                      )}
                {waits.length === 0
                    ? null
                    : line(
                          waits.join(listSeparator(locale)),
                          failed > 0 ? theme.danger : theme.attention
                      )}
            </View>
            {current ? <SolarIcon name="check" color={theme.ink} size={18} /> : null}
        </Pressable>
    )
}
