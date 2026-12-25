import { useState } from 'react'
import { RefreshControl, ScrollView, Share, View } from 'react-native'

import { ChoiceRow } from '../components/ChoiceRow'
import { Page } from '../components/PageState'
import { PeopleHeading, PersonRow } from '../components/people/PersonRow'
import { ActionButton } from '../components/primitives/ActionButton'
import { BottomSheet } from '../components/primitives/BottomSheet'
import type { MenuItem, MenuProps } from '../components/primitives/menu-types'
import { TextField } from '../components/primitives/TextField'
import { useChange } from '../components/project/use-project-change'
import { showToast } from '../components/Toast'
import { ErrorBanner, MutedText } from '../components/ui'
import { getProjectMembership } from '../lib/api'
import { askBefore, askName } from '../lib/ask'
import { formatLocaleNumber } from '../lib/dates'
import { formatList } from '../lib/list-format'
import { seededGroupWord } from '../lib/project-access'
import { queryCache, queryKeys } from '../lib/query-cache'
import { useApp } from '../lib/state'
import { useCachedQuery } from '../lib/use-query'
import {
    cancelWorkspaceInvitation,
    createTeam,
    deleteTeam,
    highestRole,
    inviteToWorkspace,
    isSameTeamName,
    readWorkspacePeople,
    removeFromWorkspace,
    renameTeam,
    resendToWorkspace,
    setInTeam,
    setWorkspaceRole,
    workspaceInvitationLink,
    workspaceRefusal,
    type WorkspaceInvitation,
    type WorkspaceMember,
    type WorkspacePeople,
    type WorkspaceRole,
} from '../lib/workspaces'

type Team = WorkspacePeople['teams'][number]

/** More projects than this are counted, not named. */
const NAMED_PROJECTS = 3

/** Who is in the workspace, who was asked to come, and the groups that open its projects. */
export function WorkspacePeopleScreen({
    workspaceId,
    onClose,
}: {
    readonly workspaceId: string
    readonly onClose: () => void
}) {
    const { say, theme, locale, client, connection, projectId } = useApp()
    const [opened, setOpened] = useState<
        { readonly kind: 'invite' } | { readonly kind: 'team'; readonly id: string } | null
    >(null)
    const [error, setError] = useState<string | null>(null)
    const query = useCachedQuery(
        client === null ? null : queryKeys.workspacePeople(workspaceId),
        async signal => {
            const [people, membership] = await Promise.all([
                readWorkspacePeople(client!, workspaceId),
                // Only to know which row is the person's own.
                projectId === null
                    ? null
                    : getProjectMembership(client!, projectId, signal).catch(() => null),
            ])
            return { ...people, me: membership?.userId ?? null }
        }
    )
    const { busy, change } = useChange(() => {
        queryCache.invalidate(queryKeys.workspacePeople(workspaceId))
        // Members and groups of the workspace are who a project can be opened to.
        queryCache.invalidate('project:')
    }, workspaceRefusal)
    if (client === null || connection === null) return null
    const server = client

    /** Said over the page once it is done. */
    const run = (work: () => Promise<void>, done: string) =>
        void change(async () => {
            await work()
            showToast(done)
        })
    async function inSheet(work: () => Promise<void>) {
        setError(null)
        await change(work, setError)
    }
    const open = (next: typeof opened) => {
        setError(null)
        setOpened(next)
    }
    const sendLink = ({ id }: WorkspaceInvitation) =>
        void Share.share({ message: workspaceInvitationLink(connection.serverUrl, id) }).catch(
            () => undefined
        )

    const roles: Readonly<Record<WorkspaceRole, string>> = {
        owner: say('access_project_role_owner'),
        admin: say('access_role_admin'),
        member: say('access_role_member'),
    }
    const teamName = (team: Team) => {
        const word = seededGroupWord(workspaceId, team)
        return word === null ? team.name : say(word)
    }
    const no = say('common_cancel')

    const memberMenu = (member: WorkspaceMember): MenuProps['groups'] => {
        const role = highestRole(member.role)
        return [
            (['admin', 'member'] as const).map(value => ({
                id: value,
                label: roles[value],
                selected: value === role,
                onPress: () => {
                    if (value !== role)
                        run(
                            () => setWorkspaceRole(server, workspaceId, member.id, value),
                            say('access_workspace_member_updated')
                        )
                },
            })),
            [
                {
                    id: 'remove',
                    icon: 'trash',
                    destructive: true,
                    label: say('access_workspace_member_remove'),
                    onPress: () =>
                        askBefore(
                            {
                                title: say('access_workspace_member_remove_title', {
                                    name: member.name,
                                }),
                                detail: say('access_workspace_member_remove_description', {
                                    email: member.email,
                                }),
                                yes: say('access_workspace_member_remove'),
                                no,
                            },
                            () =>
                                run(
                                    () => removeFromWorkspace(server, workspaceId, member.id),
                                    say('access_workspace_member_removed')
                                )
                        ),
                },
            ],
        ]
    }
    const invitationMenu = (invitation: WorkspaceInvitation): MenuProps['groups'] => [
        [
            {
                id: 'share',
                icon: 'share',
                label: say('manual_kit_share'),
                onPress: () => sendLink(invitation),
            },
            {
                id: 'resend',
                icon: 'restart',
                label: say('access_project_invitation_resend'),
                onPress: () =>
                    run(
                        () => resendToWorkspace(server, workspaceId, invitation),
                        say('access_project_invitation_resent')
                    ),
            },
        ],
        [
            {
                id: 'revoke',
                icon: 'close',
                destructive: true,
                label: say('access_workspace_invite_revoke'),
                onPress: () =>
                    askBefore(
                        {
                            title: say('access_invitation_revoke_title'),
                            detail: say('access_invitation_revoke_description', {
                                email: invitation.email,
                            }),
                            yes: say('access_invitation_revoke'),
                            no,
                        },
                        () =>
                            run(
                                () => cancelWorkspaceInvitation(server, workspaceId, invitation.id),
                                say('access_workspace_invite_revoked')
                            )
                    ),
            },
        ],
    ]
    const askForTeam = (title: string, value: string, onName: (name: string) => void) =>
        askName(
            {
                title,
                value,
                placeholder: say('access_workspace_group_new_name_placeholder'),
                maxLength: 80,
                yes: say('common_save'),
                no,
            },
            onName
        )
    /** What ends with a group, in Studio's order. */
    const teamLoss = (team: Team, invitations: readonly WorkspaceInvitation[]) => {
        const waiting = invitations.filter(({ teamId }) => teamId === team.id).length
        return [
            say('access_workspace_group_delete_description', { name: teamName(team) }),
            ...(team.projects.length === 0
                ? []
                : team.projects.length <= NAMED_PROJECTS
                  ? [
                        say('access_workspace_group_delete_projects_description', {
                            projects: formatList(
                                locale,
                                team.projects.map(({ name }) => name)
                            ),
                        }),
                    ]
                  : [
                        say('access_workspace_group_delete_project_count_description', {
                            count: team.projects.length,
                        }),
                    ]),
            ...(waiting === 0
                ? []
                : [
                      say('access_workspace_group_delete_invitations_description', {
                          count: waiting,
                          total: waiting,
                      }),
                  ]),
        ].join('\n\n')
    }
    const teamMenu = (
        team: Team,
        invitations: readonly WorkspaceInvitation[]
    ): MenuProps['groups'] => {
        const name = teamName(team)
        return [
            [
                {
                    id: 'members',
                    icon: 'check',
                    label: say('access_workspace_members_title'),
                    onPress: () => open({ kind: 'team', id: team.id }),
                },
                {
                    id: 'rename',
                    icon: 'pen',
                    label: say('access_workspace_group_new_name'),
                    onPress: () =>
                        askForTeam(say('access_workspace_group_new_name'), name, typed => {
                            if (!isSameTeamName(workspaceId, team, typed))
                                run(
                                    () => renameTeam(server, workspaceId, team.id, typed),
                                    say('access_workspace_group_updated')
                                )
                        }),
                },
            ],
            // The groups a workspace begins with stay.
            team.isDefault
                ? []
                : [
                      {
                          id: 'delete',
                          icon: 'trash',
                          destructive: true,
                          label: say('access_workspace_group_delete'),
                          onPress: () =>
                              askBefore(
                                  {
                                      title: say('access_workspace_group_delete_title'),
                                      detail: teamLoss(team, invitations),
                                      yes: say('access_workspace_group_delete'),
                                      no,
                                  },
                                  () =>
                                      run(
                                          () => deleteTeam(server, workspaceId, team.id),
                                          say('access_workspace_group_deleted')
                                      )
                              ),
                      },
                  ],
        ]
    }
    const accessOf = ({ projects }: Team) =>
        projects.length === 0
            ? say('access_workspace_group_no_projects')
            : formatList(
                  locale,
                  projects.map(
                      ({ name, role }) =>
                          `${name} (${
                              role === 'viewer'
                                  ? say('access_project_role_viewer')
                                  : role === 'editor'
                                    ? say('access_project_role_editor')
                                    : say('access_project_role_owner')
                          })`
                  )
              )

    const data = query.data
    const additions: MenuItem[] = [
        {
            id: 'invite',
            icon: 'share',
            label: say('access_project_invite_button'),
            onPress: () => open({ kind: 'invite' }),
        },
        {
            id: 'group',
            icon: 'layers',
            label: say('access_workspace_group_create'),
            onPress: () =>
                askForTeam(say('access_workspace_group_create'), '', name =>
                    run(
                        () => createTeam(server, workspaceId, name),
                        say('access_workspace_group_created')
                    )
                ),
        },
    ]
    const team =
        opened?.kind === 'team' ? data?.teams.find(({ id }) => id === opened.id) : undefined

    return (
        <>
            <Page
                title={say('access_workspace_title')}
                onClose={onClose}
                query={query}
                {...(data?.canManage === true
                    ? {
                          action: {
                              icon: 'plus' as const,
                              label: say('people_add'),
                              groups: [additions],
                          },
                      }
                    : {})}>
                {({ members, invitations, teams, canManage, me }) => (
                    <ScrollView
                        contentContainerStyle={{ paddingBottom: 48 }}
                        refreshControl={
                            <RefreshControl
                                refreshing={query.isRefreshing}
                                onRefresh={() => void query.refresh()}
                                tintColor={theme.action}
                            />
                        }>
                        {members.map(member => {
                            const role = highestRole(member.role)
                            const fixed = role === 'owner' || member.userId === me || !canManage
                            return (
                                <PersonRow
                                    key={member.id}
                                    name={member.name}
                                    second={member.email}
                                    word={roles[role]}
                                    disabled={busy}
                                    {...(fixed ? {} : { groups: memberMenu(member) })}
                                />
                            )
                        })}
                        {invitations.length === 0 ? null : (
                            <>
                                <PeopleHeading title={say('access_project_invitations_title')} />
                                {invitations.map(invitation => {
                                    const joins = teams.find(({ id }) => id === invitation.teamId)
                                    return (
                                        <PersonRow
                                            key={invitation.id}
                                            name={invitation.email}
                                            second={
                                                invitation.expiresAt <= Date.now()
                                                    ? say('access_project_invitation_expired')
                                                    : say('people_invited')
                                            }
                                            word={
                                                joins === undefined
                                                    ? say('access_workspace_invite_no_group')
                                                    : teamName(joins)
                                            }
                                            disabled={busy}
                                            groups={invitationMenu(invitation)}
                                        />
                                    )
                                })}
                            </>
                        )}
                        <PeopleHeading title={say('access_workspace_groups_title')} />
                        {teams.map(one => (
                            <PersonRow
                                key={one.id}
                                name={teamName(one)}
                                {...(canManage ? { note: accessOf(one) } : {})}
                                word={formatLocaleNumber(locale, one.userIds.length)}
                                disabled={busy}
                                {...(canManage ? { groups: teamMenu(one, invitations) } : {})}
                            />
                        ))}
                    </ScrollView>
                )}
            </Page>
            {opened?.kind === 'invite' && data !== undefined ? (
                <InviteSheet
                    choices={data.teams.map(one => ({ id: one.id, name: teamName(one) }))}
                    busy={busy}
                    error={error}
                    onClose={() => setOpened(null)}
                    onInvite={(email, teamId) =>
                        void inSheet(async () => {
                            const invitation = await inviteToWorkspace(
                                server,
                                workspaceId,
                                email,
                                teamId
                            )
                            setOpened(null)
                            showToast(say('access_workspace_invite_created'))
                            sendLink(invitation)
                        })
                    }
                />
            ) : null}
            {team === undefined || data === undefined ? null : (
                <BottomSheet
                    visible
                    onClose={() => setOpened(null)}
                    canDismiss={() => !busy}
                    title={teamName(team)}>
                    {error === null ? null : <ErrorBanner message={error} />}
                    {data.members.map(member => {
                        const isIn = team.userIds.includes(member.userId)
                        return (
                            <ChoiceRow
                                key={member.id}
                                label={member.name}
                                checked={isIn}
                                disabled={busy}
                                onPress={() =>
                                    void inSheet(() =>
                                        setInTeam(
                                            server,
                                            workspaceId,
                                            team.id,
                                            member.userId,
                                            !isIn
                                        )
                                    )
                                }
                            />
                        )
                    })}
                    <MutedText>
                        {`${say('access_workspace_group_project_access')}\n${accessOf(team)}`}
                    </MutedText>
                </BottomSheet>
            )}
        </>
    )
}

/** An address and the group it joins. The link leaves through the phone's own sheet. */
function InviteSheet({
    choices,
    busy,
    error,
    onClose,
    onInvite,
}: {
    readonly choices: readonly { readonly id: string; readonly name: string }[]
    readonly busy: boolean
    readonly error: string | null
    readonly onClose: () => void
    readonly onInvite: (email: string, teamId: string) => void
}) {
    const { say } = useApp()
    const [email, setEmail] = useState('')
    const [teamId, setTeamId] = useState<string | null>(null)
    const typed = email.trim().toLowerCase()
    return (
        <BottomSheet
            visible
            onClose={onClose}
            canDismiss={() => !busy}
            title={say('access_project_invite_button')}>
            {error === null ? null : <ErrorBanner message={error} />}
            <View style={{ gap: 14 }}>
                <TextField
                    label={say('access_workspace_invite_email')}
                    placeholder={say('access_workspace_invite_email_placeholder')}
                    value={email}
                    onChangeText={setEmail}
                    keyboardType="email-address"
                    autoComplete="email"
                    editable={!busy}
                    ltr
                />
                <View>
                    <MutedText>{say('access_workspace_invite_group')}</MutedText>
                    {choices.map(({ id, name }) => (
                        <ChoiceRow
                            key={id}
                            only
                            label={name}
                            checked={teamId === id}
                            disabled={busy}
                            onPress={() => setTeamId(id)}
                        />
                    ))}
                </View>
                <ActionButton
                    label={say('access_workspace_invite_button')}
                    loading={busy}
                    disabled={busy || teamId === null || !/^\S+@\S+$/u.test(typed)}
                    onPress={() => {
                        if (teamId !== null) onInvite(typed, teamId)
                    }}
                />
            </View>
        </BottomSheet>
    )
}
