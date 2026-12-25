import { useState } from 'react'
import { RefreshControl, ScrollView, View } from 'react-native'

import { Page } from '../components/PageState'
import { PeopleHeading, PersonRow } from '../components/people/PersonRow'
import { ActionButton } from '../components/primitives/ActionButton'
import { BottomSheet } from '../components/primitives/BottomSheet'
import type { MenuProps } from '../components/primitives/menu-types'
import { TextField } from '../components/primitives/TextField'
import { useChange } from '../components/project/use-project-change'
import { SecretBox } from '../components/SecretBox'
import { showToast } from '../components/Toast'
import { ErrorBanner, MutedText } from '../components/ui'
import { askBefore } from '../lib/ask'
import { formatDate } from '../lib/dates'
import {
    changeMember,
    eraseMemories,
    inviteToInstallation,
    peopleRefusal,
    readInstallationPeople,
    revokeInstallationInvitation,
    type InstallationInvitation,
    type InstallationMember,
} from '../lib/installation-people'
import { queryCache, queryKeys } from '../lib/query-cache'
import { useApp } from '../lib/state'
import { useCachedQuery } from '../lib/use-query'

/** Everybody with an account on the installation, and who was asked to come. */
export function InstallationPeopleScreen({ onClose }: { readonly onClose: () => void }) {
    const { say, theme, locale, client, connection } = useApp()
    const [inviting, setInviting] = useState(false)
    const query = useCachedQuery(client === null ? null : queryKeys.installationPeople(), () =>
        readInstallationPeople(client!)
    )
    const { busy, change } = useChange(
        () => queryCache.invalidate(queryKeys.installationPeople()),
        peopleRefusal
    )
    if (client === null || connection === null) return null
    const server = client
    /** Said over the page once it is done. */
    const run = (work: () => Promise<void>, done: string) =>
        void change(async () => {
            await work()
            showToast(done)
        })
    const no = say('common_cancel')
    const roles = { admin: say('access_role_admin'), member: say('access_role_member') }

    const memberMenu = (member: InstallationMember, memories: number): MenuProps['groups'] => [
        (['admin', 'member'] as const).map(role => ({
            id: role,
            label: roles[role],
            selected: role === member.role,
            onPress: () => {
                if (role !== member.role)
                    run(
                        () => changeMember(server, member.userId, { role }),
                        say('access_member_updated')
                    )
            },
        })),
        [
            ...(memories === 0
                ? []
                : [
                      {
                          id: 'memories',
                          icon: 'trash' as const,
                          destructive: true,
                          label: say('memory_member_delete'),
                          onPress: () =>
                              askBefore(
                                  {
                                      title: say('memory_member_delete_title', {
                                          name: member.name,
                                      }),
                                      detail: `${say('memory_member_delete_description', {
                                          count: memories,
                                      })} ${say('memory_search_erasure')}`,
                                      yes: say('memory_member_delete'),
                                      no,
                                  },
                                  () => void change(() => eraseMemories(server, member.userId))
                              ),
                      },
                  ]),
            member.state === 'enabled'
                ? {
                      id: 'disable',
                      icon: 'lock' as const,
                      destructive: true,
                      label: say('access_member_disable_confirm'),
                      onPress: () =>
                          askBefore(
                              {
                                  title: say('access_member_disable_title', { name: member.name }),
                                  detail: say('access_member_disable_description', {
                                      email: member.email,
                                  }),
                                  yes: say('access_member_disable_confirm'),
                                  no,
                              },
                              () =>
                                  run(
                                      () =>
                                          changeMember(server, member.userId, {
                                              state: 'disabled',
                                          }),
                                      say('access_member_updated')
                                  )
                          ),
                  }
                : {
                      id: 'enable',
                      icon: 'check' as const,
                      label: say('provider_apps_enable'),
                      onPress: () =>
                          run(
                              () => changeMember(server, member.userId, { state: 'enabled' }),
                              say('access_member_updated')
                          ),
                  },
        ],
    ]
    const invitationMenu = ({ id, targetEmail }: InstallationInvitation): MenuProps['groups'] => [
        [
            {
                id: 'revoke',
                icon: 'close',
                destructive: true,
                label: say('access_revoke_invitation'),
                onPress: () =>
                    askBefore(
                        {
                            title: say('access_invitation_revoke_title'),
                            detail: say('access_invitation_revoke_description', {
                                email: targetEmail,
                            }),
                            yes: say('access_invitation_revoke'),
                            no,
                        },
                        () =>
                            run(
                                () => revokeInstallationInvitation(server, id),
                                say('access_invitation_revoked')
                            )
                    ),
            },
        ],
    ]

    return (
        <>
            <Page
                title={say('access_instance_title')}
                onClose={onClose}
                query={query}
                action={{
                    icon: 'plus',
                    label: say('access_invite_button'),
                    onPress: () => setInviting(true),
                }}>
                {({ me, members, invitations, memories }) => (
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
                            const saved = memories[member.userId] ?? 0
                            const note = [
                                member.state === 'disabled' ? say('access_state_disabled') : '',
                                saved === 0 ? '' : say('memory_member_count', { count: saved }),
                            ].filter(Boolean)
                            return (
                                <PersonRow
                                    key={member.userId}
                                    name={member.name}
                                    second={member.email}
                                    word={roles[member.role]}
                                    note={note.join('\n')}
                                    disabled={busy}
                                    {...(member.userId === me
                                        ? {}
                                        : { groups: memberMenu(member, saved) })}
                                />
                            )
                        })}
                        {invitations.length === 0 ? null : (
                            <>
                                <PeopleHeading title={say('access_pending_title')} />
                                {invitations.map(invitation => (
                                    <PersonRow
                                        key={invitation.id}
                                        name={invitation.targetEmail}
                                        second={say('access_invitation_expires', {
                                            date: formatDate(locale, invitation.expiresAt),
                                        })}
                                        word=""
                                        disabled={busy}
                                        groups={invitationMenu(invitation)}
                                    />
                                ))}
                            </>
                        )}
                    </ScrollView>
                )}
            </Page>
            {inviting ? (
                <InviteSheet
                    busy={busy}
                    onClose={() => setInviting(false)}
                    onInvite={(email, onLink, onRefusal) =>
                        void change(
                            async () =>
                                onLink(
                                    await inviteToInstallation(server, connection.serverUrl, email)
                                ),
                            onRefusal
                        )
                    }
                />
            ) : null}
        </>
    )
}

/** An address, then the link that opens the door to it: it is given once. */
function InviteSheet({
    busy,
    onClose,
    onInvite,
}: {
    readonly busy: boolean
    readonly onClose: () => void
    readonly onInvite: (
        email: string,
        onLink: (link: string) => void,
        onRefusal: (message: string) => void
    ) => void
}) {
    const { say } = useApp()
    const [email, setEmail] = useState('')
    const [link, setLink] = useState<string | null>(null)
    const [error, setError] = useState<string | null>(null)
    const typed = email.trim().toLowerCase()
    return (
        <BottomSheet
            visible
            onClose={onClose}
            canDismiss={() => !busy}
            title={
                link === null
                    ? say('access_invite_to_scope', { name: 'Postdot' })
                    : say('access_invitation_created_for', { email: typed })
            }>
            <View style={{ gap: 14 }}>
                {error === null ? null : <ErrorBanner message={error} />}
                {link === null ? (
                    <>
                        <MutedText>{say('access_instance_invite_scope_description')}</MutedText>
                        <TextField
                            label={say('access_invite_email')}
                            placeholder={say('access_invite_email_placeholder')}
                            value={email}
                            onChangeText={setEmail}
                            keyboardType="email-address"
                            autoComplete="email"
                            editable={!busy}
                            ltr
                        />
                        <ActionButton
                            label={say('access_invite_button')}
                            loading={busy}
                            disabled={busy || !/^\S+@\S+$/u.test(typed)}
                            onPress={() => {
                                setError(null)
                                onInvite(typed, setLink, setError)
                            }}
                        />
                    </>
                ) : (
                    <>
                        <MutedText>{say('access_invitation_copy_once')}</MutedText>
                        <SecretBox text={link} />
                        <ActionButton label={say('webhooks_done')} onPress={onClose} />
                    </>
                )}
            </View>
        </BottomSheet>
    )
}
