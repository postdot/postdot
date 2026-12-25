import { useCallback, useState } from 'react'
import { FlatList, RefreshControl, Share, Text, View } from 'react-native'

import { ChannelAvatar } from '../components/brand/ChannelAvatar'
import { Page } from '../components/PageState'
import { ActionButton } from '../components/primitives/ActionButton'
import { BottomSheet } from '../components/primitives/BottomSheet'
import { Menu } from '../components/primitives/Menu'
import type { MenuProps } from '../components/primitives/menu-types'
import { TextField } from '../components/primitives/TextField'
import { showToast } from '../components/Toast'
import { ErrorBanner, Segmented } from '../components/ui'
import {
    getProjectMembership,
    isAuthenticationError,
    listProjectMembers,
    MobileApiError,
} from '../lib/api'
import { askBefore } from '../lib/ask'
import {
    cancelInvitation,
    invitationLink,
    invite,
    listGrants,
    listInvitations,
    removePerson,
    setRole,
    type Invitation,
    type ShareableRole,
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
    /** Its own access can be changed here, and not one that comes from a group. */
    readonly direct: boolean
}

interface People {
    readonly people: readonly Person[]
    /** Null for whoever may not invite. */
    readonly invitations: readonly Invitation[] | null
    readonly me: string | null
    readonly canManage: boolean
}

/** Who works on the project, and with which rights. */
export function PeopleScreen({ onClose }: { readonly onClose: () => void }) {
    const { say, t, theme, locale, client, connection, projectId, expireSession } = useApp()
    const [inviting, setInviting] = useState(false)
    const [email, setEmail] = useState('')
    const [role, setInviteRole] = useState<ShareableRole>('editor')
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState<string | null>(null)

    const load = useCallback(
        async (signal: AbortSignal): Promise<People> => {
            if (client === null || projectId === null)
                return { people: [], invitations: null, me: null, canManage: false }
            const [members, membership, grants, invitations] = await Promise.all([
                listProjectMembers(client, projectId, signal),
                getProjectMembership(client, projectId, signal),
                listGrants(client, projectId).catch(() => []),
                // Only administrators of the workspace read them.
                listInvitations(client, projectId).catch((caught: unknown) => {
                    if (caught instanceof MobileApiError && caught.status === 403) return null
                    throw caught
                }),
            ])
            const own = new Set(grants.map(({ userId }) => userId))
            return {
                people: members.map(member => ({
                    userId: member.userId,
                    name: member.name,
                    email: (member as { readonly email?: string }).email ?? '',
                    role: (member as { readonly role?: string }).role ?? 'viewer',
                    direct: own.has(member.userId),
                })),
                invitations,
                me: membership?.userId ?? null,
                canManage: membership?.role === 'owner' || invitations !== null,
            }
        },
        [client, projectId]
    )
    const query = useCachedQuery(projectId === null ? null : queryKeys.people(projectId), load)

    /** Beside the form when one is open, else over the list. */
    const report = (message: string) => (inviting ? setError(message) : showToast(message))

    async function change(work: () => Promise<void>) {
        if (projectId === null || busy) return
        setBusy(true)
        setError(null)
        try {
            await work()
            setInviting(false)
        } catch (caught) {
            if (isAuthenticationError(caught)) void expireSession()
            else if (
                caught instanceof MobileApiError &&
                caught.code === 'workspace_member_requires_grant'
            )
                report(say('access_project_workspace_member_requires_grant'))
            else report(t('pub_action_failed'))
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
        groups: MenuProps['groups'] | undefined
    ) => (
        <Menu
            row
            key={key}
            label={[name, second, word].filter(Boolean).join(', ')}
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
            </View>
            <Text style={{ color: theme.muted, fontFamily: fontFor(400, locale), fontSize: 13 }}>
                {word}
            </Text>
        </Menu>
    )
    const roleWord = (value: string) => say(roles[value] ?? studioKey('access_project_role_viewer'))
    const personMenu = (person: Person): MenuProps['groups'] => [
        (['editor', 'viewer'] as const).map(value => ({
            id: value,
            label: roleWord(value),
            selected: person.role === value,
            onPress: () => {
                if (value === person.role) return
                void change(async () => {
                    if (client === null || projectId === null) return
                    await setRole(client, projectId, person.userId, value)
                    showToast(say('access_project_member_updated'))
                })
            },
        })),
        [
            {
                id: 'remove',
                icon: 'trash',
                destructive: true,
                label: say('access_project_remove_member'),
                onPress: () =>
                    askBefore(
                        {
                            title: say('access_project_remove_title'),
                            detail: `${person.name}\n\n${say('access_project_remove_description')}`,
                            yes: say('access_project_remove_member'),
                            no: t('common_cancel'),
                        },
                        () =>
                            void change(async () => {
                                if (client === null || projectId === null) return
                                await removePerson(client, projectId, person.userId)
                                showToast(say('access_project_member_updated'))
                            })
                    ),
            },
        ],
    ]
    const invitationMenu = (invitation: Invitation): MenuProps['groups'] => [
        [
            {
                id: 'share',
                icon: 'share',
                label: say('manual_kit_share'),
                onPress: () => sendLink(invitation),
            },
            {
                id: 'revoke',
                icon: 'close',
                destructive: true,
                label: say('access_workspace_invite_revoke'),
                onPress: () =>
                    void change(async () => {
                        if (client === null || projectId === null) return
                        await cancelInvitation(client, projectId, invitation.id)
                        showToast(say('access_project_invitation_canceled'))
                    }),
            },
        ],
    ]
    const canInvite = query.data?.invitations != null
    const typed = email.trim().toLowerCase()

    return (
        <>
            <Page
                title={say('access_members_title')}
                onClose={onClose}
                query={query}
                {...(canInvite
                    ? {
                          action: {
                              icon: 'plus' as const,
                              label: say('access_project_invite_button'),
                              onPress: openInvite,
                          },
                      }
                    : {})}>
                {({ people, invitations, me, canManage }) => (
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
                                canManage &&
                                    person.direct &&
                                    person.role !== 'owner' &&
                                    person.userId !== me
                                    ? personMenu(person)
                                    : undefined
                            )
                        }
                        ListFooterComponent={
                            invitations === null || invitations.length === 0 ? undefined : (
                                <View>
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
                                        {say('access_project_invitations_title')}
                                    </Text>
                                    {invitations.map(invitation =>
                                        row(
                                            invitation.id,
                                            invitation.email,
                                            invitation.expiresAt <= Date.now()
                                                ? say('access_project_invitation_expired')
                                                : say('people_invited'),
                                            roleWord(invitation.role),
                                            invitationMenu(invitation)
                                        )
                                    )}
                                </View>
                            )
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
        </>
    )
}
