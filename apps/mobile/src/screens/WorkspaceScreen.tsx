import { useRouter } from 'expo-router'
import { useState } from 'react'
import { RefreshControl } from 'react-native'

import { ProjectMark } from '../components/brand/ProjectMark'
import { SolarIcon } from '../components/Icon'
import { Page } from '../components/PageState'
import { GroupedSection } from '../components/primitives/GroupedSection'
import type { MenuItem } from '../components/primitives/menu-types'
import { placePicture } from '../components/primitives/menu-types'
import { MenuRow } from '../components/primitives/MenuRow'
import { PageScroll } from '../components/primitives/PageScroll'
import { SettingsRow } from '../components/primitives/SettingsRow'
import { ArchiveBlock, LifecycleBlock } from '../components/project/LifecycleBlock'
import { useIdentityRows } from '../components/project/use-identity-rows'
import { useChange } from '../components/project/use-project-change'
import { EmptyState } from '../components/ui'
import { ClientsBlock } from '../components/workspace/ClientsBlock'
import { askName } from '../lib/ask'
import { invitationIn, routeOfInvitation } from '../lib/join'
import { queryCache, queryKeys } from '../lib/query-cache'
import { useApp } from '../lib/state'
import { useCachedQuery } from '../lib/use-query'
import {
    highestRole,
    readWorkspaces,
    createWorkspace,
    managesWorkspace,
    renameWorkspace,
    type ListedWorkspace,
    type WorkspaceRole,
} from '../lib/workspaces'

/** The place around the projects: who is there, its channels, its clients and itself. */
export function WorkspaceScreen({ onClose }: { readonly onClose: () => void }) {
    const { say, t, theme, client, connection, projects, projectId } = useApp()
    const router = useRouter()
    const [chosen, setChosen] = useState<string | null>(null)
    const query = useCachedQuery(client === null ? null : queryKeys.workspaceList(), () =>
        readWorkspaces(client!)
    )
    const again = () => {
        queryCache.invalidate(queryKeys.workspaces())
        queryCache.invalidate(queryKeys.projectsHome())
    }
    const { busy, change } = useChange(again)
    const identityRows = useIdentityRows(async () => again())
    const current = projects.find(({ id }) => id === projectId)?.workspaceId ?? null
    const roles: Readonly<Record<WorkspaceRole, string>> = {
        owner: say('nav_workspace_role_owner'),
        admin: say('nav_workspace_role_admin'),
        member: say('nav_workspace_role_member'),
    }

    const page = (workspace: ListedWorkspace, all: readonly ListedWorkspace[]) => {
        const manages = managesWorkspace(workspace.role)
        const to = (pathname: '/workspace-people' | '/workspace-channels') => () =>
            router.push({ pathname, params: { workspaceId: workspace.id } })
        return (
            <>
                <GroupedSection>
                    <MenuRow
                        icon={<ProjectMark project={workspace} server={connection} size={24} />}
                        label={workspace.name}
                        value={roles[highestRole(workspace.role)]}
                        disabled={busy}
                        groups={[
                            all.map(place => ({
                                id: place.id,
                                label: place.name,
                                picture: placePicture(place),
                                selected: place.id === workspace.id,
                                onPress: () => setChosen(place.id),
                            })),
                        ]}
                    />
                    {manages ? (
                        <SettingsRow
                            icon={<SolarIcon name="people" color={theme.muted} size={22} />}
                            label={say('nav_workspace_administration')}
                            onPress={to('/workspace-people')}
                        />
                    ) : null}
                    <SettingsRow
                        icon={<SolarIcon name="plug" color={theme.muted} size={22} />}
                        label={say('nav_channels')}
                        onPress={to('/workspace-channels')}
                    />
                </GroupedSection>
                {manages ? (
                    <>
                        <GroupedSection title={say('nav_workspace_settings')}>
                            {identityRows({
                                target: { kind: 'workspace', workspaceId: workspace.id },
                                named: workspace,
                                nameLabel: say('nav_workspace_name'),
                                nameLength: 80,
                                locked: busy,
                                onRename: name =>
                                    void change(() => renameWorkspace(client!, workspace.id, name)),
                            })}
                        </GroupedSection>
                        <ClientsBlock key={workspace.id} workspaceId={workspace.id} />
                        <LifecycleBlock
                            key={`${workspace.id} lifecycle`}
                            kind="workspace"
                            id={workspace.id}
                            onLeft={onClose}
                        />
                    </>
                ) : null}
                <ArchiveBlock kind="workspace" current={workspace.id} />
            </>
        )
    }

    const additions: MenuItem[] = [
        ...(query.data?.canCreate === true
            ? [
                  {
                      id: 'create',
                      icon: 'layers' as const,
                      label: say('nav_create_workspace'),
                      onPress: () =>
                          askName(
                              {
                                  title: say('nav_create_workspace'),
                                  value: '',
                                  placeholder: say('nav_workspace_name'),
                                  maxLength: 80,
                                  yes: say('nav_create_workspace'),
                                  no: say('common_cancel'),
                              },
                              name =>
                                  void change(async () => {
                                      const id = await createWorkspace(client!, name)
                                      await query.refresh()
                                      setChosen(id)
                                  })
                          ),
                  },
              ]
            : []),
        {
            id: 'join',
            icon: 'link',
            label: say('access_accept_invitation_title'),
            onPress: () =>
                askName(
                    {
                        title: say('access_accept_invitation_title'),
                        value: '',
                        placeholder: `${connection?.serverUrl ?? ''}/invite?…`,
                        maxLength: 2048,
                        keyboardType: 'url',
                        yes: t('continue_button'),
                        no: say('common_cancel'),
                        validate: text =>
                            invitationIn(text) === null
                                ? say('auth_invitation_invalid_description')
                                : null,
                    },
                    text => {
                        const link = invitationIn(text)
                        if (link !== null) router.push(routeOfInvitation(link))
                    }
                ),
        },
    ]

    return (
        <Page
            title={say('nav_workspace')}
            onClose={onClose}
            query={query}
            action={{ icon: 'plus', label: say('people_add'), groups: [additions] }}>
            {({ workspaces }) => {
                const shown =
                    workspaces.find(({ id }) => id === chosen) ??
                    workspaces.find(({ id }) => id === current) ??
                    workspaces[0]
                return (
                    <PageScroll
                        contentContainerStyle={{ padding: 12, paddingBottom: 48, gap: 24 }}
                        refreshControl={
                            <RefreshControl
                                refreshing={query.isRefreshing}
                                onRefresh={() => {
                                    again()
                                    void query.refresh()
                                }}
                                tintColor={theme.action}
                            />
                        }>
                        {shown === undefined ? (
                            <>
                                <EmptyState
                                    icon="buildings"
                                    title={say('access_workspace_unavailable')}
                                />
                                <ArchiveBlock kind="workspace" current="" />
                            </>
                        ) : (
                            page(shown, workspaces)
                        )}
                    </PageScroll>
                )
            }}
        </Page>
    )
}
