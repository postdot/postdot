import { useCallback, useState } from 'react'
import { FlatList, RefreshControl, Share, Text, View } from 'react-native'

import { ChannelAvatar } from '../components/brand/ChannelAvatar'
import { Page } from '../components/PageState'
import { GiveAccessSheet, type Choice } from '../components/people/GiveAccessSheet'
import { ActionButton } from '../components/primitives/ActionButton'
import { BottomSheet } from '../components/primitives/BottomSheet'
import { Menu } from '../components/primitives/Menu'
import type { MenuItem, MenuProps } from '../components/primitives/menu-types'
import { TextField } from '../components/primitives/TextField'
import { showToast } from '../components/Toast'
import { ErrorBanner, MutedText, Segmented } from '../components/ui'
import {
    getProjectMembership,
    isAuthenticationError,
    listProjectMembers,
    MobileApiError,
} from '../lib/api'
import { askBefore } from '../lib/ask'
import { formatList } from '../lib/list-format'
import {
    accessRefusal,
    giveTeamAccess,
    listTeamGrants,
    readWorkspace,
    removeTeam,
    seededGroupWord,
    setTeamRole,
    type TeamGrant,
} from '../lib/project-access'
import {
    cancelInvitation,
    giveAccess,
    invitationLink,
    invite,
    listGrants,
    listInvitations,
    removePerson,
    resendInvitation,
    setRole,
    type ApprovalRights,
    type Invitation,
    type ShareableRole,
    type UserGrant,
} from '../lib/project-care'
import { queryCache, queryKeys } from '../lib/query-cache'
import { useApp } from '../lib/state'
import type { StudioMessageKey } from '../lib/studio-messages'
import { studioKey } from '../lib/studio-messages'
import { contentTextStyle } from '../lib/text-direction'
import { fontFor } from '../lib/theme'
import { useCachedQuery } from '../lib/use-query'

const roles: Readonly<Record<string, StudioMessageKey>> = {
    owner: studioKey('access_project_role_owner'),
    editor: studioKey('access_project_role_editor'),
    viewer: studioKey('access_project_role_viewer'),
}

interface Person {
    readonly userId: string
    readonly name: string
    readonly email: string
    readonly role: string
    /** Its own access, which can be changed here. Null for one that comes from a group. */
    readonly direct: UserGrant | null
}

interface People {
    readonly people: readonly Person[]
    /** Null for whoever may not invite. */
    readonly invitations: readonly Invitation[] | null
    readonly me: string | null
    readonly canManage: boolean
    readonly teams: readonly (TeamGrant & { readonly name: string })[]
    /** Who and which groups of the workspace could be given access. */
    readonly choices: { readonly person: readonly Choice[]; readonly team: readonly Choice[] }
}

const nobody: People = {
    people: [],
    invitations: null,
    me: null,
    canManage: false,
    teams: [],
    choices: { person: [], team: [] },
}

/** Who works on the project, and with which rights. */
export function PeopleScreen({ onClose }: { readonly onClose: () => void }) {
    const { say, t, theme, locale, client, connection, projectId, projects, expireSession } =
        useApp()
    const workspaceId = projects.find(({ id }) => id === projectId)?.workspaceId ?? null
    const [giving, setGiving] = useState<'person' | 'team' | null>(null)
    const [inviting, setInviting] = useState(false)
    const [email, setEmail] = useState('')
    const [role, setInviteRole] = useState<ShareableRole>('editor')
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState<string | null>(null)

    const load = useCallback(
        async (signal: AbortSignal): Promise<People> => {
            if (client === null || projectId === null) return nobody
            const [members, membership, grants, invitations, teamGrants, workspace] =
                await Promise.all([
                    listProjectMembers(client, projectId, signal),
                    getProjectMembership(client, projectId, signal),
                    listGrants(client, projectId).catch(() => []),
                    // Only administrators of the workspace read them.
                    listInvitations(client, projectId).catch((caught: unknown) => {
                        if (caught instanceof MobileApiError && caught.status === 403) return null
                        throw caught
                    }),
                    listTeamGrants(client, projectId).catch(() => []),
                    workspaceId === null ? null : readWorkspace(client, workspaceId),
                ])
            const groupName = (id: string, stored: string) => {
                const team = workspace?.teams.find(one => one.id === id)
                const word = team === undefined ? null : seededGroupWord(workspaceId ?? '', team)
                return word === null ? stored : say(word)
            }
            return {
                people: members.map(member => ({
                    userId: member.userId,
                    name: member.name,
                    email: (member as { readonly email?: string }).email ?? '',
                    role: (member as { readonly role?: string }).role ?? 'viewer',
                    direct: grants.find(({ userId }) => userId === member.userId) ?? null,
                })),
                invitations,
                me: membership?.userId ?? null,
                canManage: membership?.role === 'owner' || invitations !== null,
                teams: teamGrants.map(grant => ({
                    ...grant,
                    name: groupName(grant.teamId, grant.teamName),
                })),
                choices: {
                    person: (workspace?.members ?? [])
                        .filter(({ userId }) => !grants.some(grant => grant.userId === userId))
                        .map(({ userId, name, email }) => ({ id: userId, name, second: email })),
                    team: (workspace?.teams ?? [])
                        .filter(({ id }) => !teamGrants.some(grant => grant.teamId === id))
                        .map(({ id, name }) => ({ id, name: groupName(id, name), second: '' })),
                },
            }
        },
        [client, projectId, workspaceId, say]
    )
    const query = useCachedQuery(projectId === null ? null : queryKeys.people(projectId), load)

    /** Beside the form when one is open, else over the list. */
    const report = (message: string) =>
        inviting || giving !== null ? setError(message) : showToast(message)

    async function change(work: () => Promise<void>) {
        if (projectId === null || busy) return
        setBusy(true)
        setError(null)
        try {
            await work()
            setInviting(false)
            setGiving(null)
        } catch (caught) {
            if (isAuthenticationError(caught)) void expireSession()
            else report(say(accessRefusal(caught)))
        } finally {
            setBusy(false)
            queryCache.invalidate(queryKeys.people(projectId))
        }
    }

    /** The phone's own sheet sends the link the way the person usually writes. */
    function sendLink(invitation: Invitation) {
        if (connection === null || projectId === null) return
        void Share.share({
            message: invitationLink(connection.serverUrl, projectId, invitation),
        }).catch(() => undefined)
    }

    function openInvite() {
        setError(null)
        setEmail('')
        setInviting(true)
    }

    const row = (
        key: string,
        name: string,
        second: string,
        word: string,
        note: string,
        groups: MenuProps['groups'] | undefined
    ) => (
        <Menu
            row
            key={key}
            label={[name, second, note, word].filter(Boolean).join(', ')}
            disabled={busy || groups === undefined}
            groups={groups ?? []}
            style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 14,
                minHeight: 68,
                paddingHorizontal: 20,
            }}>
            <ChannelAvatar
                name={name}
                size={40}
                backgroundColor={theme.recessed}
                foregroundColor={theme.ink}
            />
            <View style={{ flex: 1, gap: 2 }}>
                <Text
                    numberOfLines={1}
                    style={{
                        color: theme.ink,
                        fontFamily: fontFor(600, locale),
                        fontSize: 15,
                        ...contentTextStyle(name),
                    }}>
                    {name}
                </Text>
                {second === '' ? null : (
                    <Text
                        numberOfLines={1}
                        style={{
                            color: theme.muted,
                            fontFamily: fontFor(400, locale),
                            fontSize: 13,
                            ...contentTextStyle(second),
                        }}>
                        {second}
                    </Text>
                )}
                {note === '' ? null : <MutedText>{note}</MutedText>}
            </View>
            <Text style={{ color: theme.muted, fontFamily: fontFor(400, locale), fontSize: 13 }}>
                {word}
            </Text>
        </Menu>
    )
    const roleWord = (value: string) => say(roles[value] ?? studioKey('access_project_role_viewer'))
    const updated = () => showToast(say('access_project_member_updated'))
    const roleItems = (current: string, set: (role: ShareableRole) => Promise<void>): MenuItem[] =>
        (['editor', 'viewer'] as const).map(value => ({
            id: value,
            label: roleWord(value),
            selected: current === value,
            onPress: () => {
                if (value === current) return
                void change(async () => {
                    await set(value)
                    updated()
                })
            },
        }))
    const removeItem = (detail: string, remove: () => Promise<void>): MenuItem => ({
        id: 'remove',
        icon: 'trash',
        destructive: true,
        label: say('access_project_remove_access_button'),
        onPress: () =>
            askBefore(
                {
                    title: say('access_project_remove_title'),
                    detail,
                    yes: say('access_project_remove_access_button'),
                    no: t('common_cancel'),
                },
                () =>
                    void change(async () => {
                        await remove()
                        updated()
                    })
            ),
    })
    /** The two rights are for editors: owners approve anyway, and viewers write nothing. */
    const rightItems = ({ userId, canApprove, requiresApproval }: UserGrant): MenuItem[] => {
        const set = (rights: ApprovalRights) =>
            void change(async () => {
                await setRole(client!, projectId!, userId, 'editor', rights)
                updated()
            })
        return [
            {
                id: 'can-approve',
                label: say('people_approval_can_approve'),
                selected: canApprove,
                onPress: () => set({ canApprove: !canApprove, requiresApproval }),
            },
            {
                id: 'needs-approval',
                label: say('people_approval_needs_approval'),
                selected: requiresApproval,
                onPress: () => set({ canApprove, requiresApproval: !requiresApproval }),
            },
        ]
    }
    const personMenu = (person: Person, me: string | null): MenuProps['groups'] => {
        const { direct } = person
        if (direct === null || direct.role === 'owner') return []
        const rights = direct.role === 'editor' ? rightItems(direct) : []
        // Nobody changes or removes their own access.
        if (person.userId === me) return [rights]
        return [
            roleItems(direct.role, role => setRole(client!, projectId!, person.userId, role)),
            rights,
            [
                removeItem(`${person.name}\n\n${say('access_project_remove_description')}`, () =>
                    removePerson(client!, projectId!, person.userId)
                ),
            ],
        ]
    }
    const teamMenu = (team: People['teams'][number]): MenuProps['groups'] => [
        roleItems(team.role, role => setTeamRole(client!, projectId!, team.teamId, role)),
        [
            removeItem(say('access_project_remove_group_description', { name: team.name }), () =>
                removeTeam(client!, projectId!, team.teamId)
            ),
        ],
    ]
    const rightsNote = ({ direct }: Person) =>
        direct?.role !== 'editor'
            ? ''
            : formatList(locale, [
                  ...(direct.canApprove ? [say('people_approval_can_approve')] : []),
                  ...(direct.requiresApproval ? [say('people_approval_needs_approval')] : []),
              ])
    const heading = (title: string) => (
        <Text
            accessibilityRole="header"
            style={{
                paddingHorizontal: 20,
                paddingTop: 24,
                paddingBottom: 4,
                color: theme.ink,
                fontFamily: fontFor(600, locale),
                fontSize: 15,
            }}>
            {title}
        </Text>
    )
    const invitationMenu = (invitation: Invitation): MenuProps['groups'] => [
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
                    void change(async () => {
                        await resendInvitation(client!, projectId!, invitation.id)
                        showToast(say('access_project_invitation_resent'))
                    }),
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
                            no: t('common_cancel'),
                        },
                        () =>
                            void change(async () => {
                                await cancelInvitation(client!, projectId!, invitation.id)
                                showToast(say('access_project_invitation_canceled'))
                            })
                    ),
            },
        ],
    ]
    const open = (next: 'person' | 'team') => () => {
        setError(null)
        setGiving(next)
    }
    const choices = query.data?.canManage === true ? query.data.choices : nobody.choices
    const additions: MenuItem[] = [
        ...(query.data?.invitations == null
            ? []
            : [
                  {
                      id: 'invite',
                      icon: 'share' as const,
                      label: say('access_project_invite_button'),
                      onPress: openInvite,
                  },
              ]),
        ...(choices.person.length === 0
            ? []
            : [
                  {
                      id: 'person',
                      icon: 'plus' as const,
                      label: say('access_project_add_member'),
                      onPress: open('person'),
                  },
              ]),
        ...(choices.team.length === 0
            ? []
            : [
                  {
                      id: 'team',
                      icon: 'layers' as const,
                      label: say('access_project_add_group'),
                      onPress: open('team'),
                  },
              ]),
    ]
    const typed = email.trim().toLowerCase()

    return (
        <>
            <Page
                title={say('access_members_title')}
                onClose={onClose}
                query={query}
                {...(additions.length === 0
                    ? {}
                    : {
                          action: {
                              icon: 'plus' as const,
                              label: say('people_add'),
                              groups: [additions],
                          },
                      })}>
                {({ people, invitations, me, canManage, teams }) => (
                    <FlatList
                        data={people}
                        keyExtractor={person => person.userId}
                        contentContainerStyle={{ paddingBottom: 48 }}
                        refreshControl={
                            <RefreshControl
                                refreshing={query.isRefreshing}
                                onRefresh={() => void query.refresh()}
                                tintColor={theme.action}
                            />
                        }
                        renderItem={({ item: person }) =>
                            row(
                                person.userId,
                                person.name,
                                person.email,
                                roleWord(person.role),
                                canManage ? rightsNote(person) : '',
                                canManage ? menuOrNone(personMenu(person, me)) : undefined
                            )
                        }
                        ListFooterComponent={
                            <View>
                                {invitations === null || invitations.length === 0 ? null : (
                                    <>
                                        {heading(say('access_project_invitations_title'))}
                                        {invitations.map(invitation =>
                                            row(
                                                invitation.id,
                                                invitation.email,
                                                invitation.expiresAt <= Date.now()
                                                    ? say('access_project_invitation_expired')
                                                    : say('people_invited'),
                                                roleWord(invitation.role),
                                                '',
                                                invitationMenu(invitation)
                                            )
                                        )}
                                    </>
                                )}
                                {teams.length === 0 ? null : (
                                    <>
                                        {heading(say('access_project_groups_title'))}
                                        {teams.map(team =>
                                            row(
                                                team.teamId,
                                                team.name,
                                                '',
                                                roleWord(team.role),
                                                '',
                                                canManage && team.role !== 'owner'
                                                    ? teamMenu(team)
                                                    : undefined
                                            )
                                        )}
                                    </>
                                )}
                            </View>
                        }
                    />
                )}
            </Page>
            <BottomSheet
                visible={inviting}
                onClose={() => setInviting(false)}
                canDismiss={() => !busy}
                title={say('access_project_invite_button')}>
                {error === null ? null : <ErrorBanner message={error} />}
                <View style={{ gap: 14 }}>
                    <TextField
                        label={say('access_project_invite_email')}
                        value={email}
                        onChangeText={setEmail}
                        placeholder={say('access_invite_email_placeholder')}
                        keyboardType="email-address"
                        autoComplete="email"
                        editable={!busy}
                        ltr
                    />
                    <Segmented<ShareableRole>
                        label={say('access_project_invite_role')}
                        value={role}
                        options={[
                            { value: 'editor', label: roleWord('editor') },
                            { value: 'viewer', label: roleWord('viewer') },
                        ]}
                        onChange={setInviteRole}
                    />
                    <ActionButton
                        label={say('access_project_invite_button')}
                        loading={busy}
                        disabled={busy || !/^\S+@\S+$/u.test(typed)}
                        onPress={() =>
                            void change(async () => {
                                if (client === null || projectId === null) return
                                sendLink(await invite(client, projectId, typed, role))
                                showToast(say('access_project_invitation_created'))
                            })
                        }
                    />
                </View>
            </BottomSheet>
            {giving === null ? null : (
                <GiveAccessSheet
                    title={
                        giving === 'person'
                            ? say('access_project_add_member')
                            : say('access_project_add_group')
                    }
                    choices={choices[giving]}
                    busy={busy}
                    error={error}
                    onClose={() => setGiving(null)}
                    onGive={(id, chosenRole) =>
                        void change(async () => {
                            await (giving === 'person' ? giveAccess : giveTeamAccess)(
                                client!,
                                projectId!,
                                id,
                                chosenRole
                            )
                            updated()
                        })
                    }
                />
            )}
        </>
    )
}

/** A row without anything to change opens nothing. */
const menuOrNone = (groups: MenuProps['groups']): MenuProps['groups'] | undefined =>
    groups.flat().length === 0 ? undefined : groups
