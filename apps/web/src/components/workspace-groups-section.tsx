import { Alert, AlertDescription, AlertTitle } from '@postdot/ui/components/alert'
import { Button } from '@postdot/ui/components/button'
import {
    Dialog,
    DialogClose,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
    DialogTrigger,
} from '@postdot/ui/components/dialog'
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuTrigger,
} from '@postdot/ui/components/dropdown-menu'
import { Field, FieldLabel } from '@postdot/ui/components/field'
import { IconButton } from '@postdot/ui/components/icon-button'
import { Input } from '@postdot/ui/components/input'
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from '@postdot/ui/components/select'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@postdot/ui/components/tabs'
import { AddIcon } from '@solar-icons/react/linear/add'
import { CheckIcon } from '@solar-icons/react/linear/check'
import { MenuDotsIcon } from '@solar-icons/react/linear/menu-dots'
import { PenIcon } from '@solar-icons/react/linear/pen'
import { RefreshIcon } from '@solar-icons/react/linear/refresh'
import { TrashBinMinimalisticIcon } from '@solar-icons/react/linear/trash-bin-minimalistic'
import { UserCrossRoundedIcon } from '@solar-icons/react/linear/user-cross-rounded'
import { UserPlusRoundedIcon } from '@solar-icons/react/linear/user-plus-rounded'
import { UsersGroupTwoRoundedIcon } from '@solar-icons/react/linear/users-group-two-rounded'
import { useEffect, useState, type ComponentProps, type FormEvent } from 'react'

import { EmptyState } from '@/components/empty-state'
import { UserAvatar } from '@/components/identity-visuals'
import {
    SettingsPage,
    SettingsSection,
    SettingsCard,
    SettingsRow,
} from '@/components/settings-layout'
import {
    api,
    ApiError,
    formatApiError,
    type WorkspaceInvitation,
    type WorkspaceSummary,
    type ProjectTeamGrant,
    type WorkspaceTeamMember,
} from '@/lib/api'
import { useDashboardGlobal } from '@/lib/dashboard-context'
import { formatNumber } from '@/lib/format'
import { useLanguage } from '@/lib/i18n'
import { usePeopleHighlight } from '@/lib/people-highlight'
import { isUnchangedSeedName, workspaceGroupName } from '@/lib/workspace-group-name'
import * as m from '@/paraglide/messages.js'

interface WorkspaceGroupsSectionProps {
    readonly person?: string
    readonly workspaceId: string
}

type TeamMembersById = Record<string, WorkspaceTeamMember[]>

interface WorkspaceTeamProject {
    readonly id: string
    readonly name: string
    readonly role: ProjectTeamGrant['role']
}

type TeamProjectsById = Record<string, WorkspaceTeamProject[]>

export function WorkspaceGroupsSection({ workspaceId, person }: WorkspaceGroupsSectionProps) {
    const { locale } = useLanguage()
    const highlight = usePeopleHighlight(person)
    const { session } = useDashboardGlobal()
    const [workspace, setWorkspace] = useState<WorkspaceSummary | null>(null)
    const [teamMembers, setTeamMembers] = useState<TeamMembersById>({})
    const [teamProjects, setTeamProjects] = useState<TeamProjectsById>({})
    const [invitations, setInvitations] = useState<WorkspaceInvitation[]>([])
    const [addingToTeam, setAddingToTeam] = useState<string | null>(null)
    const [tab, setTab] = useState({ value: 'members', person })
    const view = tab.person === person ? tab.value : 'members'
    const [activeForm, setActiveForm] = useState<'invite' | 'group' | null>(null)
    const [newTeamName, setNewTeamName] = useState('')
    const [editingTeamId, setEditingTeamId] = useState<string | null>(null)
    const [teamToDelete, setTeamToDelete] = useState<WorkspaceSummary['teams'][number] | null>(null)
    const [editingTeamName, setEditingTeamName] = useState('')
    const [selectedMemberByTeam, setSelectedMemberByTeam] = useState<Record<string, string>>({})
    const [inviteEmail, setInviteEmail] = useState('')
    const [inviteTeamId, setInviteTeamId] = useState('')
    const [pendingAction, setPendingAction] = useState<string | null>(null)
    const [memberToRemove, setMemberToRemove] = useState<
        WorkspaceSummary['members'][number] | null
    >(null)
    const [invitationToRevoke, setInvitationToRevoke] = useState<WorkspaceInvitation | null>(null)
    const [error, setError] = useState<string | null>(null)
    const [notice, setNotice] = useState<string | null>(null)
    const [reloadVersion, setReloadVersion] = useState(0)

    useEffect(() => {
        let cancelled = false

        async function load() {
            setWorkspace(null)
            setTeamMembers({})
            setTeamProjects({})
            setInvitations([])
            setSelectedMemberByTeam({})
            setEditingTeamId(null)
            setActiveForm(null)
            setNewTeamName('')
            setInviteEmail('')
            setInviteTeamId('')
            setError(null)
            setNotice(null)

            try {
                const summary = await api.getWorkspace(workspaceId)
                const canManageSummary =
                    summary.membership.role === 'owner' || summary.membership.role === 'admin'
                const [members, workspaceInvitations, workspaceProjects] = await Promise.all([
                    Promise.all(
                        summary.teams.map(async team => ({
                            teamId: team.id,
                            members: (await api.listWorkspaceTeamMembers(workspaceId, team.id))
                                .members,
                        }))
                    ),
                    canManageSummary
                        ? api.listWorkspaceInvitations(workspaceId)
                        : Promise.resolve({ invitations: [] as WorkspaceInvitation[] }),
                    canManageSummary
                        ? api.listProjects()
                        : Promise.resolve({
                              projects: [] as Array<{
                                  id: string
                                  name: string
                                  workspaceId: string | null
                              }>,
                          }),
                ])
                const projects = workspaceProjects.projects.filter(
                    project => project.workspaceId === workspaceId
                )
                const projectGrants = await Promise.all(
                    projects.map(async project => ({
                        project,
                        grants: (await api.listProjectTeamGrants(project.id)).grants,
                    }))
                )
                const projectsByTeamId: TeamProjectsById = {}
                const knownTeamIds = new Set(summary.teams.map(team => team.id))
                for (const { project, grants } of projectGrants) {
                    for (const grant of grants) {
                        if (!knownTeamIds.has(grant.teamId)) continue
                        projectsByTeamId[grant.teamId] = [
                            ...(projectsByTeamId[grant.teamId] ?? []),
                            { id: project.id, name: project.name, role: grant.role },
                        ]
                    }
                }
                if (cancelled) return
                setWorkspace(summary)
                setTeamMembers(Object.fromEntries(members.map(item => [item.teamId, item.members])))
                setTeamProjects(projectsByTeamId)
                setInvitations(
                    workspaceInvitations.invitations.filter(
                        invitation => invitation.status === 'pending'
                    )
                )
            } catch (caughtError) {
                if (!cancelled) setError(workspaceGroupsErrorMessage(caughtError))
            }
        }

        void load()
        return () => {
            cancelled = true
        }
    }, [reloadVersion, workspaceId])

    const canManage =
        workspace?.membership.role === 'owner' || workspace?.membership.role === 'admin'

    async function runAction(action: string, operation: () => Promise<void>) {
        setPendingAction(action)
        setError(null)
        setNotice(null)
        try {
            await operation()
        } catch (caughtError) {
            setError(workspaceGroupsErrorMessage(caughtError))
        } finally {
            setPendingAction(null)
        }
    }

    async function handleCreateTeam(event: FormEvent<HTMLFormElement>) {
        event.preventDefault()
        const name = newTeamName.trim()
        if (!canManage || name === '' || pendingAction !== null) return

        await runAction('create', async () => {
            const response = await api.createWorkspaceTeam(workspaceId, name)
            setWorkspace(current =>
                current === null
                    ? current
                    : { ...current, teams: [...current.teams, response.team] }
            )
            setTeamMembers(current => ({ ...current, [response.team.id]: [] }))
            setNewTeamName('')
            setNotice(m.access_workspace_group_created())
            setActiveForm(null)
        })
    }

    function beginRename(teamId: string, name: string) {
        setEditingTeamId(teamId)
        setEditingTeamName(name)
        setError(null)
        setNotice(null)
    }

    function cancelRename() {
        setEditingTeamId(null)
        setEditingTeamName('')
    }

    async function handleRenameTeam(event: FormEvent<HTMLFormElement>, teamId: string) {
        event.preventDefault()
        const name = editingTeamName.trim()
        if (!canManage || name === '' || pendingAction !== null) return
        // The field seeds the localized seed label (settings-22): saving it
        // unchanged keeps the stored seed, so translations keep working.
        const team = workspace?.teams.find(candidate => candidate.id === teamId)
        if (team && isUnchangedSeedName(workspaceId, team, name)) {
            cancelRename()
            return
        }

        await runAction(`rename:${teamId}`, async () => {
            const response = await api.renameWorkspaceTeam(workspaceId, teamId, name)
            setWorkspace(current =>
                current === null
                    ? current
                    : {
                          ...current,
                          teams: current.teams.map(team =>
                              team.id === teamId ? response.team : team
                          ),
                      }
            )
            cancelRename()
            setNotice(m.access_workspace_group_updated())
        })
    }

    async function handleDeleteTeam(teamId: string) {
        if (!canManage || pendingAction !== null) return

        await runAction(`delete:${teamId}`, async () => {
            await api.deleteWorkspaceTeam(workspaceId, teamId)
            setWorkspace(current =>
                current === null
                    ? current
                    : { ...current, teams: current.teams.filter(team => team.id !== teamId) }
            )
            setNotice(m.access_workspace_group_deleted())
        })
    }

    async function handleAddMember(teamId: string) {
        const userId = selectedMemberByTeam[teamId]
        if (!canManage || userId === undefined || userId === '' || pendingAction !== null) return

        await runAction(`add:${teamId}`, async () => {
            const response = await api.addWorkspaceTeamMember(workspaceId, teamId, userId)
            setTeamMembers(current => ({
                ...current,
                [teamId]: [...(current[teamId] ?? []), response.member],
            }))
            updateTeamMemberCount(teamId, 1)
            setSelectedMemberByTeam(current => ({ ...current, [teamId]: '' }))
            setNotice(m.access_workspace_group_member_added())
        })
    }

    async function handleRemoveMember(teamId: string, userId: string) {
        if (!canManage || pendingAction !== null) return

        await runAction(`remove:${teamId}:${userId}`, async () => {
            await api.removeWorkspaceTeamMember(workspaceId, teamId, userId)
            setTeamMembers(current => ({
                ...current,
                [teamId]: (current[teamId] ?? []).filter(member => member.userId !== userId),
            }))
            updateTeamMemberCount(teamId, -1)
            setNotice(m.access_workspace_group_member_removed())
        })
    }

    async function handleCreateInvitation(event: FormEvent<HTMLFormElement>) {
        event.preventDefault()
        const email = inviteEmail.trim().toLowerCase()
        if (!canManage || email === '' || inviteTeamId === '' || pendingAction !== null) {
            return
        }

        await runAction('invite', async () => {
            const response = await api.createWorkspaceInvitation(workspaceId, email, inviteTeamId)
            setInvitations(current => [response.invitation, ...current])
            setInviteEmail('')
            setInviteTeamId('')
            setNotice(m.access_workspace_invite_created())
            setActiveForm(null)
        })
    }

    async function handleRevokeInvitation(invitationId: string) {
        if (!canManage || pendingAction !== null) return

        await runAction(`revoke-invite:${invitationId}`, async () => {
            await api.cancelWorkspaceInvitation(workspaceId, invitationId)
            setInvitations(current => current.filter(invitation => invitation.id !== invitationId))
            setNotice(m.access_workspace_invite_revoked())
        })
    }

    async function handleUpdateWorkspaceMember(memberId: string, role: 'admin' | 'member') {
        if (!canManage || pendingAction !== null) return

        await runAction(`workspace-member:${memberId}`, async () => {
            const response = await api.updateWorkspaceMemberRole(workspaceId, memberId, role)
            setWorkspace(current =>
                current === null
                    ? current
                    : {
                          ...current,
                          members: current.members.map(member =>
                              member.id === memberId ? response.member : member
                          ),
                      }
            )
            setNotice(m.access_workspace_member_updated())
        })
    }

    async function handleRemoveWorkspaceMember(memberId: string) {
        if (!canManage || pendingAction !== null) return

        const member = workspace?.members.find(candidate => candidate.id === memberId)
        if (member === undefined) return

        await runAction(`remove-workspace-member:${memberId}`, async () => {
            await api.removeWorkspaceMember(workspaceId, memberId)
            setWorkspace(current => {
                if (current === null) return current
                return {
                    ...current,
                    members: current.members.filter(candidate => candidate.id !== memberId),
                    teams: current.teams.map(team => {
                        const wasInTeam = (teamMembers[team.id] ?? []).some(
                            teamMember => teamMember.userId === member.userId
                        )
                        return wasInTeam
                            ? { ...team, memberCount: Math.max(0, team.memberCount - 1) }
                            : team
                    }),
                }
            })
            setTeamMembers(current =>
                Object.fromEntries(
                    Object.entries(current).map(([teamId, members]) => [
                        teamId,
                        members.filter(teamMember => teamMember.userId !== member.userId),
                    ])
                )
            )
            setNotice(m.access_workspace_member_removed())
        })
    }

    function updateTeamMemberCount(teamId: string, delta: number) {
        setWorkspace(current =>
            current === null
                ? current
                : {
                      ...current,
                      teams: current.teams.map(team =>
                          team.id === teamId
                              ? { ...team, memberCount: Math.max(0, team.memberCount + delta) }
                              : team
                      ),
                  }
        )
    }

    if (workspace === null) {
        return (
            <>
                <SettingsPage title={m.access_workspace_title()}>
                    {error ? (
                        <Alert variant="destructive">
                            <AlertTitle>{m.access_workspace_groups_action_failed()}</AlertTitle>
                            <AlertDescription className="flex flex-wrap items-center gap-x-3 gap-y-2">
                                <span>{error}</span>
                                <Button
                                    className="shrink-0"
                                    onClick={() => setReloadVersion(current => current + 1)}
                                    size="sm"
                                    type="button"
                                    variant="ghost">
                                    <RefreshIcon aria-hidden="true" />
                                    {m.common_retry()}
                                </Button>
                            </AlertDescription>
                        </Alert>
                    ) : (
                        <p className="text-sm text-muted-foreground" role="status">
                            {m.access_workspace_groups_loading()}
                        </p>
                    )}
                </SettingsPage>
            </>
        )
    }

    const workspaceMembersById = new Map(
        workspace.members.map(member => [member.userId, member] as const)
    )
    const groupNames = Object.fromEntries(
        workspace.teams.map(team => [team.id, workspaceGroupName(workspaceId, team)])
    )
    const showingGroups = view === 'groups'

    return (
        <>
            <Dialog
                open={activeForm !== null}
                onOpenChange={open => {
                    if (!open && pendingAction === null) setActiveForm(null)
                }}>
                <SettingsPage
                    title={m.access_workspace_title()}
                    action={
                        canManage ? (
                            <DialogTrigger
                                onClick={() => {
                                    setError(null)
                                    setActiveForm(showingGroups ? 'group' : 'invite')
                                }}
                                render={<Button disabled={pendingAction !== null} />}>
                                {showingGroups ? (
                                    <>
                                        <AddIcon aria-hidden="true" />
                                        {m.access_workspace_group_create()}
                                    </>
                                ) : (
                                    <>
                                        <UserPlusRoundedIcon aria-hidden="true" />
                                        {m.access_project_invite_button()}
                                    </>
                                )}
                            </DialogTrigger>
                        ) : undefined
                    }>
                    {error && activeForm === null ? (
                        <Alert variant="destructive">
                            <AlertTitle>{m.access_workspace_groups_action_failed()}</AlertTitle>
                            <AlertDescription>{error}</AlertDescription>
                        </Alert>
                    ) : null}
                    {notice ? (
                        <p
                            className="flex items-center gap-2 text-sm text-state-success"
                            role="status">
                            <CheckIcon aria-hidden="true" className="size-4" />
                            {notice}
                        </p>
                    ) : null}

                    <Tabs
                        value={view}
                        onValueChange={value => setTab({ value: String(value), person })}>
                        <TabsList variant="line">
                            <TabsTrigger value="members">
                                {m.access_workspace_members_title()}
                            </TabsTrigger>
                            <TabsTrigger value="groups">
                                {m.access_workspace_groups_title()}
                            </TabsTrigger>
                        </TabsList>
                        <TabsContent value="members" className="space-y-8">
                            <SettingsCard>
                                <ul
                                    className="divide-y divide-border"
                                    aria-label={m.access_workspace_members_title()}>
                                    {workspace.members.map(member => {
                                        const isCurrent = member.userId === session.user.id
                                        const isOwner = hasWorkspaceMemberRole(member.role, 'owner')
                                        const pendingMemberAction =
                                            pendingAction === `workspace-member:${member.id}` ||
                                            pendingAction === `remove-workspace-member:${member.id}`

                                        return (
                                            <li
                                                key={member.id}
                                                {...highlight('member', member.id)}
                                                aria-busy={pendingMemberAction}
                                                className="aria-[current=true]:bg-surface-selected">
                                                <SettingsRow
                                                    icon={
                                                        <UserAvatar
                                                            imageUrl={member.image}
                                                            name={member.name}
                                                            seed={member.userId}
                                                            size="sm"
                                                        />
                                                    }
                                                    title={member.name}
                                                    description={member.email}
                                                    control={
                                                        <div className="flex items-center gap-3">
                                                            <span className="text-sm text-muted-foreground">
                                                                {isOwner
                                                                    ? m.access_project_role_owner()
                                                                    : hasWorkspaceMemberRole(
                                                                            member.role,
                                                                            'admin'
                                                                        )
                                                                      ? m.access_role_admin()
                                                                      : m.access_role_member()}
                                                            </span>
                                                            {canManage && !isOwner && !isCurrent ? (
                                                                <DropdownMenu>
                                                                    <DropdownMenuTrigger
                                                                        render={
                                                                            <IconButton
                                                                                size="icon"
                                                                                variant="ghost"
                                                                                label={m.people_actions(
                                                                                    {
                                                                                        name: member.name,
                                                                                    }
                                                                                )}
                                                                                disabled={
                                                                                    pendingAction !==
                                                                                    null
                                                                                }
                                                                            />
                                                                        }>
                                                                        <MenuDotsIcon aria-hidden="true" />
                                                                    </DropdownMenuTrigger>
                                                                    <DropdownMenuContent align="end">
                                                                        {(
                                                                            [
                                                                                'admin',
                                                                                'member',
                                                                            ] as const
                                                                        )
                                                                            .filter(role =>
                                                                                role === 'admin'
                                                                                    ? !hasWorkspaceMemberRole(
                                                                                          member.role,
                                                                                          'admin'
                                                                                      )
                                                                                    : hasWorkspaceMemberRole(
                                                                                          member.role,
                                                                                          'admin'
                                                                                      )
                                                                            )
                                                                            .map(role => (
                                                                                <DropdownMenuItem
                                                                                    key={role}
                                                                                    onClick={() =>
                                                                                        void handleUpdateWorkspaceMember(
                                                                                            member.id,
                                                                                            role
                                                                                        )
                                                                                    }>
                                                                                    {m.people_change_role(
                                                                                        {
                                                                                            role:
                                                                                                role ===
                                                                                                'admin'
                                                                                                    ? m.access_role_admin()
                                                                                                    : m.access_role_member(),
                                                                                        }
                                                                                    )}
                                                                                </DropdownMenuItem>
                                                                            ))}
                                                                        <DropdownMenuItem
                                                                            variant="destructive"
                                                                            onClick={() =>
                                                                                setMemberToRemove(
                                                                                    member
                                                                                )
                                                                            }>
                                                                            {m.access_workspace_member_remove()}
                                                                        </DropdownMenuItem>
                                                                    </DropdownMenuContent>
                                                                </DropdownMenu>
                                                            ) : null}
                                                        </div>
                                                    }
                                                />
                                            </li>
                                        )
                                    })}
                                </ul>
                            </SettingsCard>

                            {canManage && invitations.length > 0 ? (
                                <SettingsSection
                                    id="workspace-invite-title"
                                    title={m.access_project_invitations_title()}>
                                    <SettingsCard>
                                        <ul className="divide-y divide-border">
                                            {invitations.map(invitation => (
                                                <li
                                                    key={invitation.id}
                                                    {...highlight('invitation', invitation.id)}
                                                    className="aria-[current=true]:bg-surface-selected">
                                                    <SettingsRow
                                                        title={invitation.email}
                                                        description={
                                                            invitation.teamId === undefined
                                                                ? m.access_workspace_invite_no_group()
                                                                : (groupNames[invitation.teamId] ??
                                                                  m.access_workspace_invite_no_group())
                                                        }
                                                        control={
                                                            <DropdownMenu>
                                                                <DropdownMenuTrigger
                                                                    render={
                                                                        <IconButton
                                                                            variant="ghost"
                                                                            size="icon-sm"
                                                                            label={m.people_actions(
                                                                                {
                                                                                    name: invitation.email,
                                                                                }
                                                                            )}
                                                                            disabled={
                                                                                pendingAction !==
                                                                                null
                                                                            }
                                                                        />
                                                                    }>
                                                                    <MenuDotsIcon aria-hidden="true" />
                                                                </DropdownMenuTrigger>
                                                                <DropdownMenuContent align="end">
                                                                    <DropdownMenuItem
                                                                        aria-label={m.access_workspace_invite_revoke_label(
                                                                            {
                                                                                email: invitation.email,
                                                                            }
                                                                        )}
                                                                        disabled={
                                                                            pendingAction !== null
                                                                        }
                                                                        onClick={() =>
                                                                            setInvitationToRevoke(
                                                                                invitation
                                                                            )
                                                                        }>
                                                                        {m.access_workspace_invite_revoke()}
                                                                    </DropdownMenuItem>
                                                                </DropdownMenuContent>
                                                            </DropdownMenu>
                                                        }
                                                    />
                                                </li>
                                            ))}
                                        </ul>
                                    </SettingsCard>
                                </SettingsSection>
                            ) : null}
                        </TabsContent>
                        <TabsContent value="groups" className="space-y-4">
                            {workspace.teams.every(team => team.isDefault) ? (
                                <EmptyState
                                    icon={<UsersGroupTwoRoundedIcon aria-hidden="true" />}
                                    layout="compact"
                                    title={m.access_workspace_groups_empty()}
                                />
                            ) : null}
                            {workspace.teams.map(team => {
                                const name = groupNames[team.id] ?? team.name
                                const members = teamMembers[team.id] ?? []
                                const projects = teamProjects[team.id] ?? []
                                const memberIds = new Set(members.map(member => member.userId))
                                const availableMembers = workspace.members.filter(
                                    member => !memberIds.has(member.userId)
                                )
                                const isRenaming = editingTeamId === team.id
                                const isAdding = addingToTeam === team.id
                                const selectedMember = selectedMemberByTeam[team.id] ?? ''

                                return (
                                    <article key={team.id} aria-labelledby={`group-${team.id}`}>
                                        <SettingsCard>
                                            <SettingsRow
                                                icon={<UsersGroupTwoRoundedIcon />}
                                                title={
                                                    <span
                                                        aria-level={2}
                                                        className="wrap-anywhere"
                                                        id={`group-${team.id}`}
                                                        role="heading">
                                                        {name}
                                                    </span>
                                                }
                                                description={
                                                    team.isDefault
                                                        ? m.access_workspace_group_default()
                                                        : undefined
                                                }
                                                control={
                                                    canManage && !isRenaming ? (
                                                        <div className="flex items-center gap-1">
                                                            <GroupIconButton
                                                                disabled={pendingAction !== null}
                                                                label={m.access_workspace_group_rename_label(
                                                                    { name }
                                                                )}
                                                                onClick={() =>
                                                                    beginRename(team.id, name)
                                                                }>
                                                                <PenIcon aria-hidden="true" />
                                                            </GroupIconButton>
                                                            {team.isDefault ? null : (
                                                                <GroupIconButton
                                                                    disabled={
                                                                        pendingAction !== null
                                                                    }
                                                                    label={m.access_workspace_group_delete_label(
                                                                        { name }
                                                                    )}
                                                                    onClick={() =>
                                                                        setTeamToDelete(team)
                                                                    }>
                                                                    <TrashBinMinimalisticIcon aria-hidden="true" />
                                                                </GroupIconButton>
                                                            )}
                                                        </div>
                                                    ) : undefined
                                                }
                                            />
                                            {isRenaming ? (
                                                <form
                                                    className="flex flex-wrap items-center gap-2 px-4 py-3"
                                                    onSubmit={event =>
                                                        void handleRenameTeam(event, team.id)
                                                    }>
                                                    <Input
                                                        aria-label={m.access_workspace_group_new_name()}
                                                        autoFocus
                                                        className="min-w-0 flex-1 basis-36"
                                                        maxLength={80}
                                                        value={editingTeamName}
                                                        onChange={event =>
                                                            setEditingTeamName(event.target.value)
                                                        }
                                                        onKeyDown={event => {
                                                            if (event.key === 'Escape')
                                                                cancelRename()
                                                        }}
                                                    />
                                                    <Button
                                                        disabled={
                                                            pendingAction !== null ||
                                                            editingTeamName.trim() === ''
                                                        }
                                                        size="sm"
                                                        type="submit">
                                                        {m.common_save()}
                                                    </Button>
                                                    <Button
                                                        disabled={pendingAction !== null}
                                                        onClick={cancelRename}
                                                        size="sm"
                                                        type="button"
                                                        variant="ghost">
                                                        {m.common_cancel()}
                                                    </Button>
                                                </form>
                                            ) : null}
                                            {members.length > 0 ? (
                                                <ul
                                                    className="divide-y divide-border"
                                                    aria-label={name}>
                                                    {members.map(teamMember => {
                                                        const member = workspaceMembersById.get(
                                                            teamMember.userId
                                                        )
                                                        const displayName =
                                                            member?.name ?? teamMember.userId
                                                        return (
                                                            <li key={teamMember.id}>
                                                                <SettingsRow
                                                                    media={
                                                                        <UserAvatar
                                                                            imageUrl={
                                                                                member?.image ??
                                                                                null
                                                                            }
                                                                            name={displayName}
                                                                            seed={teamMember.userId}
                                                                            size="sm"
                                                                        />
                                                                    }
                                                                    title={
                                                                        <span className="wrap-anywhere">
                                                                            {displayName}
                                                                        </span>
                                                                    }
                                                                    description={
                                                                        <span className="wrap-anywhere">
                                                                            {member?.email ??
                                                                                teamMember.userId}
                                                                        </span>
                                                                    }
                                                                    control={
                                                                        canManage ? (
                                                                            <GroupIconButton
                                                                                disabled={
                                                                                    pendingAction !==
                                                                                    null
                                                                                }
                                                                                label={m.access_workspace_group_remove_member_label(
                                                                                    {
                                                                                        name: displayName,
                                                                                    }
                                                                                )}
                                                                                onClick={() =>
                                                                                    void handleRemoveMember(
                                                                                        team.id,
                                                                                        teamMember.userId
                                                                                    )
                                                                                }>
                                                                                <UserCrossRoundedIcon aria-hidden="true" />
                                                                            </GroupIconButton>
                                                                        ) : undefined
                                                                    }
                                                                />
                                                            </li>
                                                        )
                                                    })}
                                                </ul>
                                            ) : null}
                                            {canManage ? (
                                                <SettingsRow
                                                    title={m.access_workspace_group_project_access()}
                                                    description={
                                                        projects.length === 0
                                                            ? m.access_workspace_group_no_projects()
                                                            : projects.map(project => (
                                                                  <span
                                                                      key={project.id}
                                                                      className="block wrap-anywhere">
                                                                      {project.name}{' '}
                                                                      <span>
                                                                          (
                                                                          {project.role === 'editor'
                                                                              ? m.access_project_role_editor()
                                                                              : m.access_project_role_viewer()}
                                                                          )
                                                                      </span>
                                                                  </span>
                                                              ))
                                                    }
                                                />
                                            ) : null}
                                            {canManage && availableMembers.length > 0 ? (
                                                <div className="space-y-2 px-4 py-3">
                                                    <Button
                                                        aria-expanded={isAdding}
                                                        onClick={() =>
                                                            setAddingToTeam(
                                                                isAdding ? null : team.id
                                                            )
                                                        }
                                                        size="sm"
                                                        type="button"
                                                        variant="ghost">
                                                        <UserPlusRoundedIcon aria-hidden="true" />
                                                        {m.access_workspace_invite_title()}
                                                    </Button>
                                                    {isAdding ? (
                                                        <div className="flex flex-col gap-2 page-sm:flex-row">
                                                            <Select
                                                                items={Object.fromEntries(
                                                                    availableMembers.map(member => [
                                                                        member.userId,
                                                                        member.name,
                                                                    ])
                                                                )}
                                                                value={selectedMember}
                                                                onValueChange={value =>
                                                                    setSelectedMemberByTeam(
                                                                        current => ({
                                                                            ...current,
                                                                            [team.id]: value ?? '',
                                                                        })
                                                                    )
                                                                }>
                                                                <SelectTrigger
                                                                    aria-label={m.access_workspace_group_add_member()}
                                                                    className="min-w-0 flex-1"
                                                                    disabled={
                                                                        pendingAction !== null
                                                                    }
                                                                    size="sm">
                                                                    <SelectValue
                                                                        placeholder={m.access_workspace_group_member_placeholder()}
                                                                    />
                                                                </SelectTrigger>
                                                                <SelectContent align="start">
                                                                    {availableMembers.map(
                                                                        member => (
                                                                            <SelectItem
                                                                                key={member.userId}
                                                                                value={
                                                                                    member.userId
                                                                                }>
                                                                                {member.name}
                                                                            </SelectItem>
                                                                        )
                                                                    )}
                                                                </SelectContent>
                                                            </Select>
                                                            <Button
                                                                disabled={
                                                                    pendingAction !== null ||
                                                                    selectedMember === ''
                                                                }
                                                                onClick={() =>
                                                                    void handleAddMember(team.id)
                                                                }
                                                                size="sm"
                                                                type="button">
                                                                {m.access_workspace_group_add_button()}
                                                            </Button>
                                                        </div>
                                                    ) : null}
                                                </div>
                                            ) : null}
                                        </SettingsCard>
                                    </article>
                                )
                            })}
                        </TabsContent>
                    </Tabs>
                </SettingsPage>
                <DialogContent className="sm:max-w-lg" showCloseButton={false}>
                    <DialogHeader>
                        <DialogTitle>
                            {activeForm === 'invite'
                                ? m.access_invite_to_scope({ name: workspace.workspace.name })
                                : m.access_workspace_group_create()}
                        </DialogTitle>
                    </DialogHeader>
                    {error ? (
                        <Alert variant="destructive">
                            <AlertTitle>{m.access_workspace_groups_action_failed()}</AlertTitle>
                            <AlertDescription>{error}</AlertDescription>
                        </Alert>
                    ) : null}
                    {activeForm === 'invite' ? (
                        <form
                            className="grid gap-4"
                            onSubmit={event => void handleCreateInvitation(event)}>
                            <div className="grid items-start gap-4 page-sm:grid-cols-[minmax(0,1fr)_10rem]">
                                <Field className="min-w-0 gap-2">
                                    <FieldLabel htmlFor="workspace-invite-email">
                                        {m.access_workspace_invite_email()}
                                    </FieldLabel>
                                    <Input
                                        disabled={pendingAction !== null}
                                        id="workspace-invite-email"
                                        placeholder={m.access_workspace_invite_email_placeholder()}
                                        required
                                        type="email"
                                        value={inviteEmail}
                                        onChange={event => setInviteEmail(event.target.value)}
                                    />
                                </Field>
                                <Field className="min-w-0 gap-2">
                                    <FieldLabel htmlFor="workspace-invite-group">
                                        {m.access_workspace_invite_group()}
                                    </FieldLabel>
                                    <Select
                                        items={groupNames}
                                        value={inviteTeamId}
                                        onValueChange={value => setInviteTeamId(value ?? '')}>
                                        <SelectTrigger
                                            aria-label={m.access_workspace_invite_group()}
                                            className="w-full"
                                            disabled={pendingAction !== null}
                                            id="workspace-invite-group">
                                            <SelectValue
                                                placeholder={m.access_workspace_invite_group_placeholder()}
                                            />
                                        </SelectTrigger>
                                        <SelectContent align="start">
                                            {workspace.teams.map(team => (
                                                <SelectItem key={team.id} value={team.id}>
                                                    {groupNames[team.id]}
                                                </SelectItem>
                                            ))}
                                        </SelectContent>
                                    </Select>
                                </Field>
                            </div>
                            <DialogFooter>
                                <DialogClose
                                    render={
                                        <Button
                                            variant="outline"
                                            disabled={pendingAction !== null}
                                        />
                                    }>
                                    {m.common_cancel()}
                                </DialogClose>
                                <Button
                                    disabled={
                                        pendingAction !== null ||
                                        inviteEmail.trim() === '' ||
                                        inviteTeamId === ''
                                    }
                                    type="submit">
                                    <UserPlusRoundedIcon aria-hidden="true" />
                                    {m.access_workspace_invite_button()}
                                </Button>
                            </DialogFooter>
                        </form>
                    ) : (
                        <form className="grid gap-4" onSubmit={handleCreateTeam}>
                            <Field className="min-w-0 flex-1 gap-2">
                                <FieldLabel htmlFor="workspace-group-name">
                                    {m.access_workspace_group_new_name()}
                                </FieldLabel>
                                <Input
                                    disabled={pendingAction !== null}
                                    id="workspace-group-name"
                                    maxLength={80}
                                    placeholder={m.access_workspace_group_new_name_placeholder()}
                                    value={newTeamName}
                                    onChange={event => setNewTeamName(event.target.value)}
                                />
                            </Field>
                            <DialogFooter>
                                <DialogClose
                                    render={
                                        <Button
                                            variant="outline"
                                            disabled={pendingAction !== null}
                                        />
                                    }>
                                    {m.common_cancel()}
                                </DialogClose>
                                <Button
                                    disabled={pendingAction !== null || newTeamName.trim() === ''}
                                    type="submit">
                                    <AddIcon aria-hidden="true" />
                                    {m.access_workspace_group_create()}
                                </Button>
                            </DialogFooter>
                        </form>
                    )}
                </DialogContent>
            </Dialog>
            <Dialog
                open={memberToRemove !== null}
                onOpenChange={open => {
                    if (!open && pendingAction === null) setMemberToRemove(null)
                }}>
                <DialogContent
                    className="bg-surface-raised sm:max-w-md"
                    showCloseButton={pendingAction === null}>
                    <DialogHeader className="pr-8">
                        <DialogTitle>
                            {memberToRemove
                                ? m.access_workspace_member_remove_title({
                                      name: memberToRemove.name,
                                  })
                                : ''}
                        </DialogTitle>
                        <DialogDescription>
                            {memberToRemove
                                ? m.access_workspace_member_remove_description({
                                      email: memberToRemove.email,
                                  })
                                : ''}
                        </DialogDescription>
                    </DialogHeader>
                    <DialogFooter>
                        <Button
                            disabled={pendingAction !== null}
                            onClick={() => setMemberToRemove(null)}
                            size="sm"
                            type="button"
                            variant="outline">
                            {m.common_cancel()}
                        </Button>
                        <Button
                            disabled={pendingAction !== null}
                            onClick={() => {
                                if (memberToRemove === null) return
                                const targetId = memberToRemove.id
                                void handleRemoveWorkspaceMember(targetId).finally(() =>
                                    setMemberToRemove(null)
                                )
                            }}
                            size="sm"
                            type="button"
                            variant="destructive">
                            {m.access_workspace_member_remove()}
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>
            <Dialog
                open={invitationToRevoke !== null}
                onOpenChange={open => {
                    if (!open && pendingAction === null) setInvitationToRevoke(null)
                }}>
                <DialogContent
                    className="bg-surface-raised sm:max-w-md"
                    showCloseButton={pendingAction === null}>
                    <DialogHeader className="pr-8">
                        <DialogTitle>
                            {invitationToRevoke ? m.access_invitation_revoke_title() : ''}
                        </DialogTitle>
                        <DialogDescription>
                            {invitationToRevoke
                                ? m.access_invitation_revoke_description({
                                      email: invitationToRevoke.email,
                                  })
                                : ''}
                        </DialogDescription>
                    </DialogHeader>
                    <DialogFooter>
                        <Button
                            disabled={pendingAction !== null}
                            onClick={() => setInvitationToRevoke(null)}
                            size="sm"
                            type="button"
                            variant="outline">
                            {m.common_cancel()}
                        </Button>
                        <Button
                            disabled={pendingAction !== null}
                            onClick={() => {
                                if (invitationToRevoke === null) return
                                const invitationId = invitationToRevoke.id
                                void handleRevokeInvitation(invitationId).finally(() =>
                                    setInvitationToRevoke(null)
                                )
                            }}
                            size="sm"
                            type="button"
                            variant="destructive">
                            {m.access_invitation_revoke()}
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>
            <Dialog
                open={teamToDelete !== null}
                onOpenChange={open => {
                    if (!open && pendingAction === null) setTeamToDelete(null)
                }}>
                <DialogContent
                    className="bg-surface-raised sm:max-w-md"
                    showCloseButton={pendingAction === null}>
                    <DialogHeader className="pr-8">
                        <DialogTitle>
                            {teamToDelete ? m.access_workspace_group_delete_title() : ''}
                        </DialogTitle>
                        <DialogDescription>
                            {teamToDelete
                                ? m.access_workspace_group_delete_description({
                                      name: teamToDelete.name,
                                  })
                                : ''}
                        </DialogDescription>
                        {teamToDelete !== null &&
                        (teamProjects[teamToDelete.id] ?? []).length > 0 ? (
                            <p className="wrap-anywhere text-sm text-muted-foreground">
                                {groupDeleteAccessLine(
                                    (teamProjects[teamToDelete.id] ?? []).map(
                                        project => project.name
                                    ),
                                    locale
                                )}
                            </p>
                        ) : null}
                        {teamToDelete !== null &&
                        invitations.filter(invitation => invitation.teamId === teamToDelete.id)
                            .length > 0 ? (
                            <p className="text-sm text-muted-foreground">
                                {m.access_workspace_group_delete_invitations_description({
                                    count: invitations.filter(
                                        invitation => invitation.teamId === teamToDelete.id
                                    ).length,
                                    total: formatNumber(
                                        invitations.filter(
                                            invitation => invitation.teamId === teamToDelete.id
                                        ).length,
                                        locale
                                    ),
                                })}
                            </p>
                        ) : null}
                    </DialogHeader>
                    <DialogFooter>
                        <Button
                            disabled={pendingAction !== null}
                            onClick={() => setTeamToDelete(null)}
                            size="sm"
                            type="button"
                            variant="outline">
                            {m.common_cancel()}
                        </Button>
                        <Button
                            disabled={pendingAction !== null}
                            onClick={() => {
                                if (teamToDelete === null) return
                                const teamId = teamToDelete.id
                                void handleDeleteTeam(teamId).finally(() => setTeamToDelete(null))
                            }}
                            size="sm"
                            type="button"
                            variant="destructive">
                            {m.access_workspace_group_delete()}
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>
        </>
    )
}

function GroupIconButton({
    children,
    label,
    ...props
}: Pick<ComponentProps<typeof Button>, 'children' | 'disabled' | 'onClick'> & {
    readonly label: string
}) {
    return (
        <IconButton label={label} size="icon-sm" type="button" variant="ghost" {...props}>
            {children}
        </IconButton>
    )
}

function hasWorkspaceMemberRole(role: string, expected: 'owner' | 'admin') {
    return role.split(',').some(part => part.trim() === expected)
}

/**
 * One short line for the group-delete confirm: names the projects the group
 * grants access to, or only the count when the list is long.
 */
export function groupDeleteAccessLine(projectNames: readonly string[], locale: string): string {
    if (projectNames.length <= 3) {
        return m.access_workspace_group_delete_projects_description({
            projects: projectNames.join(', '),
        })
    }
    return m.access_workspace_group_delete_project_count_description({
        count: formatNumber(projectNames.length, locale),
    })
}

function workspaceGroupsErrorMessage(error: unknown) {
    if (error instanceof ApiError && error.code === 'workspace_operation_failed') {
        return m.access_workspace_groups_action_failed()
    }
    if (error instanceof ApiError) {
        if (error.code === 'workspace_owner_protected') {
            return m.access_workspace_owner_protected()
        }
        if (error.code === 'workspace_self_update') {
            return m.access_workspace_self_update()
        }
        if (error.code === 'workspace_self_removal') {
            return m.access_workspace_self_removal()
        }
        if (error.code === 'workspace_last_admin') {
            return m.access_workspace_last_admin()
        }
    }
    return formatApiError(error)
}
