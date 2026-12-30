import {
    defaultPermissions,
    permissionLevels,
    type ProjectPermissions,
} from '@postdot/core/assistant-permissions'
import { useState } from 'react'
import { RefreshControl, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { SolarIcon } from '../components/Icon'
import { Page } from '../components/PageState'
import { GroupedSection } from '../components/primitives/GroupedSection'
import { Menu } from '../components/primitives/Menu'
import { placePicture } from '../components/primitives/menu-types'
import { PageScroll } from '../components/primitives/PageScroll'
import { SegmentedControl } from '../components/primitives/SegmentedControl'
import { SettingsRow } from '../components/primitives/SettingsRow'
import { ErrorBanner } from '../components/ui'
import { isAuthenticationError } from '../lib/api'
import {
    changePermissions,
    choiceLabels,
    familyLabels,
    levelWords,
    readPermissions,
    type PermissionChange,
} from '../lib/assistant-permissions'
import { formatDay } from '../lib/dates'
import { queryCache, queryKeys } from '../lib/query-cache'
import { useApp } from '../lib/state'
import { contentTextStyle } from '../lib/text-direction'
import { fontFor } from '../lib/theme'
import { useCachedQuery } from '../lib/use-query'

/** What the person lets their Assistant do without asking, project by project. */
export function AssistantPermissionsScreen({
    projectId: asked,
    onClose,
}: {
    readonly projectId: string | null
    readonly onClose: () => void
}) {
    const { say, theme, locale, projects, projectId: open, connection: server } = useApp()
    const [chosen, setChosen] = useState(asked ?? open)
    const project = projects.find(({ id }) => id === chosen) ?? projects[0]
    const saved = useCachedQuery(
        server === null || project === undefined
            ? null
            : queryKeys.assistantPermissions(project.id),
        () => readPermissions(server!, project!.id)
    )
    return (
        <Page
            title={say('nav_preferences_assistant_permissions')}
            onClose={onClose}
            query={saved}
            above={
                project === undefined ? null : (
                    <Menu
                        fill
                        label={say('nav_project')}
                        groups={[
                            projects.map(item => ({
                                id: item.id,
                                label: item.name,
                                picture: placePicture(item),
                                selected: item.id === project.id,
                                onPress: () => setChosen(item.id),
                            })),
                        ]}
                        style={{
                            flexDirection: 'row',
                            alignItems: 'center',
                            alignSelf: 'flex-start',
                            gap: 6,
                            minHeight: 48,
                            marginHorizontal: 20,
                        }}>
                        <Text
                            numberOfLines={1}
                            style={{
                                flexShrink: 1,
                                color: theme.ink,
                                fontFamily: fontFor(600, locale),
                                fontSize: 18,
                                lineHeight: 26,
                                ...contentTextStyle(project.name),
                            }}>
                            {project.name}
                        </Text>
                        <SolarIcon name="chevronDown" color={theme.muted} size={18} />
                    </Menu>
                )
            }>
            {data => (
                <PermissionLines
                    key={data.projectId}
                    saved={data}
                    timeZone={project?.timeZone ?? 'UTC'}
                    refreshing={saved.isRefreshing}
                    onRefresh={() => void saved.refresh()}
                />
            )}
        </Page>
    )
}

function PermissionLines({
    saved,
    timeZone,
    refreshing,
    onRefresh,
}: {
    readonly saved: ProjectPermissions
    readonly timeZone: string
    readonly refreshing: boolean
    readonly onRefresh: () => void
}) {
    const { say, t, theme, locale, connection: server, expireSession } = useApp()
    const insets = useSafeAreaInsets()
    const [pending, setPending] = useState(false)
    const [failed, setFailed] = useState(false)
    const { projectId, level, families, inExtension } = saved

    async function change(next: PermissionChange) {
        if (server === null || pending) return
        setPending(true)
        setFailed(false)
        try {
            queryCache.set(
                queryKeys.assistantPermissions(projectId),
                await changePermissions(server, projectId, next)
            )
        } catch (caught) {
            if (isAuthenticationError(caught)) void expireSession()
            else setFailed(true)
        } finally {
            setPending(false)
        }
    }

    const quiet = {
        color: theme.muted,
        fontFamily: fontFor(400, locale),
        fontSize: 13,
        lineHeight: 18,
    }
    return (
        <PageScroll
            refreshControl={
                <RefreshControl
                    refreshing={refreshing}
                    onRefresh={onRefresh}
                    tintColor={theme.muted}
                />
            }
            contentContainerStyle={{ padding: 16, gap: 16, paddingBottom: insets.bottom + 24 }}>
            <View style={{ gap: 10 }}>
                <SegmentedControl
                    label={say('nav_preferences_assistant_permissions')}
                    value={level}
                    onChange={next => void change({ level: next })}
                    options={permissionLevels.map(value => ({
                        value,
                        label: say(levelWords[value].label),
                    }))}
                />
                <Text accessibilityLiveRegion="polite" style={{ ...quiet, paddingHorizontal: 4 }}>
                    {level === null
                        ? say('permission_level_mixed_hint')
                        : say(levelWords[level].hint)}
                </Text>
                {inExtension && families.every(({ chosenAt }) => chosenAt === null) ? (
                    <Text style={{ ...quiet, paddingHorizontal: 4 }}>
                        {say('permission_extension_hint')}
                    </Text>
                ) : null}
            </View>
            {failed ? <ErrorBanner message={t('pub_action_failed')} /> : null}
            <GroupedSection>
                {families.map(({ family, choice, chosenAt }) => {
                    const label = say(familyLabels[family])
                    const detail =
                        chosenAt !== null && choice !== defaultPermissions[family]
                            ? say('permission_chosen_hint', {
                                  date: formatDay(locale, chosenAt, timeZone),
                              })
                            : family === 'write'
                              ? say('permission_write_hint')
                              : null
                    return (
                        <Menu
                            row
                            fill
                            key={family}
                            label={`${label}: ${say(choiceLabels[choice])}`}
                            disabled={pending}
                            groups={[
                                (['ask', 'alone'] as const).map(value => ({
                                    id: value,
                                    label: say(choiceLabels[value]),
                                    selected: value === choice,
                                    onPress: () => {
                                        if (value !== choice) void change({ family, choice: value })
                                    },
                                })),
                            ]}
                            style={{
                                flexDirection: 'row',
                                alignItems: 'center',
                                gap: 12,
                                minHeight: 56,
                                paddingHorizontal: 16,
                                paddingVertical: 8,
                            }}>
                            <View style={{ flex: 1, gap: 2 }}>
                                <Text
                                    style={{
                                        color: theme.ink,
                                        fontFamily: fontFor(400, locale),
                                        fontSize: 15,
                                        lineHeight: 21,
                                    }}>
                                    {label}
                                </Text>
                                {detail === null ? null : <Text style={quiet}>{detail}</Text>}
                            </View>
                            <Text style={{ ...quiet, fontSize: 14 }}>
                                {say(choiceLabels[choice])}
                            </Text>
                            <SolarIcon name="chevronDown" color={theme.muted} size={16} />
                        </Menu>
                    )
                })}
            </GroupedSection>
            <GroupedSection title={say('permission_always_title')}>
                <SettingsRow label={say('permission_access_label')} />
                <SettingsRow label={say('permission_share_label')} />
            </GroupedSection>
        </PageScroll>
    )
}
