import { Alert, AlertDescription } from '@postdot/ui/components/alert'
import { Button } from '@postdot/ui/components/button'
import {
    Dialog,
    DialogClose,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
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
import { toast } from '@postdot/ui/components/toast'
import { KeyMinimalisticIcon } from '@solar-icons/react/linear/key-minimalistic'
import { MenuDotsIcon } from '@solar-icons/react/linear/menu-dots'
import { UserPlusRoundedIcon } from '@solar-icons/react/linear/user-plus-rounded'
import { UsersGroupTwoRoundedIcon } from '@solar-icons/react/linear/users-group-two-rounded'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState, type FormEvent } from 'react'

import { EmptyState } from '@/components/empty-state'
import { UserAvatar } from '@/components/identity-visuals'
import { CopyButton, SecretBox } from '@/components/secret-box'
import {
    SettingsCard,
    SettingsErrorState,
    SettingsLoadingState,
    SettingsPage,
    SettingsRow,
    SettingsSection,
    SettingsStatusLine,
} from '@/components/settings-layout'
import {
    api,
    ApiError,
    formatApiError,
    type AccessInstanceMembership,
    type AccessInstanceMembershipUpdate,
    type AccessInvitation,
    type AccessSummary,
} from '@/lib/api'
import { useDashboardGlobal } from '@/lib/dashboard-context'
import { getBrowserTimeZone } from '@/lib/date-time'
import { formatDate } from '@/lib/format'
import { useLanguage } from '@/lib/i18n'
import * as m from '@/paraglide/messages.js'

interface InstanceAccessSettingsPageProps {
    readonly invitationToken?: string
    readonly organizationInvitationId?: string
    readonly organizationInvitationProjectId?: string
    readonly onInvitationHandled: () => Promise<void>
}

interface CreatedInvitationView {
    readonly invitation: AccessInvitation
    readonly link: string
}

export function InstanceAccessSettingsPage({
    invitationToken,
    organizationInvitationId,
    organizationInvitationProjectId,
    onInvitationHandled,
}: InstanceAccessSettingsPageProps) {
    const { locale } = useLanguage()
    const global = useDashboardGlobal()
    const [access, setAccess] = useState<AccessSummary | null>(null)
    const [members, setMembers] = useState<AccessInstanceMembership[] | null>(null)
    const [invitations, setInvitations] = useState<AccessInvitation[] | null>(null)
    const [email, setEmail] = useState('')
    const [createdInvitation, setCreatedInvitation] = useState<CreatedInvitationView | null>(null)
    const invitationToastId = useRef<string | null>(null)
    const [pendingAction, setPendingAction] = useState<string | null>(null)
    const [error, setError] = useState<string | null>(null)
    const [loading, setLoading] = useState(true)
    const [inviteOpen, setInviteOpen] = useState(false)
    const [memberToDisable, setMemberToDisable] = useState<AccessInstanceMembership | null>(null)
    const [invitationToRevoke, setInvitationToRevoke] = useState<AccessInvitation | null>(null)
    // Administrators see how many preferences each member saved, never their text (ADR-106 §8).
    const queryClient = useQueryClient()
    const memoryCounts = useQuery({
        queryKey: ['assistant-memory-counts'],
        queryFn: api.listAssistantMemoryCounts,
        retry: false,
    })
    const memoryCount = (userId: string) =>
        memoryCounts.data?.members.find(item => item.userId === userId)?.count ?? 0
    const [memoryToErase, setMemoryToErase] = useState<AccessInstanceMembership | null>(null)
    const [reloadVersion, setReloadVersion] = useState(0)

    useEffect(() => {
        let cancelled = false

        async function load() {
            setLoading(true)
            setAccess(null)
            setMembers(null)
            setInvitations(null)
            setError(null)
            try {
                const summary = await api.getInstanceAccess()
                if (cancelled) return
                setAccess(summary)
                if (summary.isAdmin) {
                    const [memberResponse, invitationResponse] = await Promise.all([
                        api.listAccessMembers(),
                        api.listAccessInvitations(),
                    ])
                    if (!cancelled) {
                        setMembers(memberResponse.members)
                        setInvitations(invitationResponse.invitations)
                    }
                } else {
                    setMembers([])
                    setInvitations([])
                }
            } catch (caughtError) {
                if (!cancelled) {
                    setAccess(null)
                    setMembers(null)
                    setInvitations(null)
                    setError(accessErrorMessage(caughtError))
                }
            } finally {
                if (!cancelled) setLoading(false)
            }
        }

        void load()
        return () => {
            cancelled = true
        }
    }, [reloadVersion])

    // The created invitation link is shown once: leaving or reloading the
    // page (including a back-forward-cache restore) drops it, and its
    // confirmation toast with it, for good.
    useEffect(() => {
        if (createdInvitation === null) return
        const clear = () => {
            setCreatedInvitation(null)
            if (invitationToastId.current !== null) {
                toast.close(invitationToastId.current)
                invitationToastId.current = null
            }
        }
        const onPageShow = (event: PageTransitionEvent) => {
            if (event.persisted) clear()
        }
        window.addEventListener('pagehide', clear)
        window.addEventListener('pageshow', onPageShow)
        return () => {
            window.removeEventListener('pagehide', clear)
            window.removeEventListener('pageshow', onPageShow)
        }
    }, [createdInvitation])

    const pendingInvitations =
        invitations?.filter(invitation => invitation.state === 'pending') ?? []

    async function handleCreateInvitation(event: FormEvent<HTMLFormElement>) {
        event.preventDefault()
        const targetEmail = email.trim().toLowerCase()
        if (targetEmail === '') {
            setError(m.access_invite_email_required())
            return
        }
        if (pendingAction !== null) return

        await runAction('create', async () => {
            const response = await api.createAccessInvitation(targetEmail)
            const url = new URL('/invite', window.location.origin)
            url.searchParams.set('token', response.token)
            setCreatedInvitation({ invitation: response.invitation, link: url.toString() })
            setEmail('')
            setInviteOpen(false)
            setInvitations(current =>
                current === null ? [response.invitation] : [response.invitation, ...current]
            )
            invitationToastId.current = toast.add({
                title: m.access_invitation_created(),
                type: 'success',
            })
        })
    }

    async function handleRevokeInvitation(invitationId: string) {
        if (pendingAction !== null) return

        await runAction(`revoke:${invitationId}`, async () => {
            await api.revokeAccessInvitation(invitationId)
            setInvitations(
                current => current?.filter(invitation => invitation.id !== invitationId) ?? null
            )
            setCreatedInvitation(current =>
                current?.invitation.id === invitationId ? null : current
            )
            toast.add({ title: m.access_invitation_revoked(), type: 'success' })
        })
    }

    async function handleUpdateMember(userId: string, update: AccessInstanceMembershipUpdate) {
        const member = members?.find(candidate => candidate.userId === userId)
        if (
            member === undefined ||
            member.userId === access?.membership?.userId ||
            pendingAction !== null
        )
            return

        await runAction(`member:${userId}`, async () => {
            const response = await api.updateAccessMember(userId, update)
            setMembers(
                current =>
                    current?.map(candidate =>
                        candidate.userId === userId ? response.membership : candidate
                    ) ?? null
            )
            toast.add({ title: m.access_member_updated(), type: 'success' })
        })
    }

    async function handleAcceptInvitation() {
        if (invitationToken === undefined || pendingAction !== null) return

        await runAction('accept', async () => {
            const response = await api.acceptAccessInvitation(invitationToken)
            setAccess(current =>
                current === null ? current : { ...current, membership: response.instanceMembership }
            )
            toast.add({ title: m.access_invitation_accepted(), type: 'success' })
            await onInvitationHandled()
        })
    }

    async function handleAcceptOrganizationInvitation() {
        if (organizationInvitationId === undefined || pendingAction !== null) return

        await runAction('accept-project', async () => {
            await api.acceptOrganizationInvitation(organizationInvitationId)
            toast.add({
                title:
                    organizationInvitationProjectId === undefined
                        ? m.access_workspace_invitation_accepted()
                        : m.access_project_invitation_accepted(),
                type: 'success',
            })
            await onInvitationHandled()
        })
    }

    async function runAction(action: string, operation: () => Promise<void>) {
        setError(null)
        setPendingAction(action)
        try {
            await operation()
        } catch (caughtError) {
            setError(accessErrorMessage(caughtError))
        } finally {
            setPendingAction(null)
        }
    }

    return (
        <SettingsPage
            title={m.access_instance_title()}
            action={
                access?.isAdmin ? (
                    <Button onClick={() => setInviteOpen(true)}>
                        <UserPlusRoundedIcon aria-hidden="true" />
                        {m.access_invite_button()}
                    </Button>
                ) : undefined
            }>
            {error && !inviteOpen ? (
                <SettingsErrorState
                    message={error}
                    onRetry={() => setReloadVersion(current => current + 1)}
                    retryDisabled={loading}
                    retryLabel={m.common_retry()}
                    title={m.access_action_failed()}
                />
            ) : null}

            {loading ? (
                <SettingsLoadingState label={m.access_instance_loading()} />
            ) : error !== null ? null : (
                <>
                    {invitationToken ? (
                        <SettingsSection
                            id="accept-invitation-title"
                            title={m.access_accept_invitation_title()}
                            info={m.access_accept_invitation_description()}>
                            <Button
                                type="button"
                                disabled={pendingAction !== null || access === null}
                                onClick={() => void handleAcceptInvitation()}>
                                {m.access_accept_invitation_button()}
                            </Button>
                        </SettingsSection>
                    ) : null}

                    {organizationInvitationId ? (
                        <SettingsSection
                            id="accept-organization-invitation-title"
                            title={
                                organizationInvitationProjectId === undefined
                                    ? m.access_workspace_invitation_accept_title()
                                    : m.access_project_invitation_accept_title()
                            }
                            info={
                                organizationInvitationProjectId === undefined
                                    ? m.access_workspace_invitation_accept_description()
                                    : m.access_project_invitation_accept_description()
                            }>
                            <Button
                                type="button"
                                disabled={pendingAction !== null}
                                onClick={() => void handleAcceptOrganizationInvitation()}>
                                {organizationInvitationProjectId === undefined
                                    ? m.access_workspace_invitation_accept_button()
                                    : m.access_project_invitation_accept_button()}
                            </Button>
                        </SettingsSection>
                    ) : null}

                    {!access?.isAdmin ? (
                        <SettingsSection
                            id="installation-membership"
                            title={m.access_membership_title()}>
                            {access ? (
                                <SettingsStatusLine>
                                    {access.instance.state === 'claimed'
                                        ? m.access_instance_claimed()
                                        : m.access_instance_claimable()}
                                </SettingsStatusLine>
                            ) : null}
                            {access === null ? (
                                <SettingsLoadingState label={m.access_instance_loading()} />
                            ) : access.membership === null ? (
                                <EmptyState
                                    description={m.access_no_membership_description()}
                                    icon={<KeyMinimalisticIcon aria-hidden="true" />}
                                    layout="compact"
                                    title={m.access_no_membership()}
                                />
                            ) : (
                                <SettingsCard>
                                    <SettingsRow
                                        media={
                                            <UserAvatar
                                                imageUrl={global.session.user.image}
                                                name={access.membership.name}
                                                seed={access.membership.userId}
                                                size="sm"
                                            />
                                        }
                                        title={access.membership.name}
                                        description={access.membership.email}
                                        control={
                                            <span className="text-sm text-muted-foreground">
                                                {instanceRoleLabel(access.membership.role)}
                                            </span>
                                        }
                                    />
                                </SettingsCard>
                            )}
                        </SettingsSection>
                    ) : null}

                    {access?.isAdmin ? (
                        <>
                            <SettingsSection
                                id="installation-members"
                                title={m.access_members_title()}>
                                {members === null ? (
                                    <SettingsLoadingState label={m.access_instance_loading()} />
                                ) : members.length === 0 ? (
                                    <EmptyState
                                        icon={<UsersGroupTwoRoundedIcon aria-hidden="true" />}
                                        layout="compact"
                                        title={m.access_members_empty()}
                                    />
                                ) : (
                                    <SettingsCard>
                                        <ul
                                            className="divide-y divide-border"
                                            aria-label={m.access_members_title()}>
                                            {members.map(member => {
                                                const isCurrent =
                                                    member.userId === access.membership?.userId
                                                const isPending =
                                                    pendingAction === `member:${member.userId}`

                                                return (
                                                    <li key={member.userId} aria-busy={isPending}>
                                                        <SettingsRow
                                                            icon={
                                                                <UserAvatar
                                                                    name={member.name}
                                                                    seed={member.userId}
                                                                    imageUrl={
                                                                        isCurrent
                                                                            ? global.session.user
                                                                                  .image
                                                                            : null
                                                                    }
                                                                    size="sm"
                                                                />
                                                            }
                                                            title={member.name}
                                                            description={
                                                                memoryCount(member.userId) > 0
                                                                    ? `${member.email}, ${m.memory_member_count({ count: memoryCount(member.userId) })}`
                                                                    : member.email
                                                            }
                                                            control={
                                                                <div className="flex items-center gap-3">
                                                                    <span
                                                                        role="group"
                                                                        aria-label={m.access_member_role_label(
                                                                            {
                                                                                email: member.email,
                                                                            }
                                                                        )}
                                                                        className="text-sm text-muted-foreground">
                                                                        {instanceRoleLabel(
                                                                            member.role
                                                                        )}
                                                                    </span>
                                                                    {isCurrent ? (
                                                                        <span
                                                                            className="sr-only"
                                                                            role="group"
                                                                            aria-label={m.access_member_state_label(
                                                                                {
                                                                                    email: member.email,
                                                                                }
                                                                            )}>
                                                                            {member.state ===
                                                                            'enabled'
                                                                                ? m.access_state_enabled()
                                                                                : m.access_state_disabled()}
                                                                        </span>
                                                                    ) : (
                                                                        <DropdownMenu>
                                                                            <DropdownMenuTrigger
                                                                                render={
                                                                                    <IconButton
                                                                                        variant="ghost"
                                                                                        size="icon-sm"
                                                                                        disabled={
                                                                                            pendingAction !==
                                                                                            null
                                                                                        }
                                                                                        label={m.access_member_role_label(
                                                                                            {
                                                                                                email: member.email,
                                                                                            }
                                                                                        )}
                                                                                    />
                                                                                }>
                                                                                <MenuDotsIcon />
                                                                            </DropdownMenuTrigger>
                                                                            <DropdownMenuContent align="end">
                                                                                {(
                                                                                    [
                                                                                        'admin',
                                                                                        'member',
                                                                                    ] as const
                                                                                ).map(role => (
                                                                                    <DropdownMenuItem
                                                                                        key={role}
                                                                                        disabled={
                                                                                            member.role ===
                                                                                            role
                                                                                        }
                                                                                        onClick={() =>
                                                                                            void handleUpdateMember(
                                                                                                member.userId,
                                                                                                {
                                                                                                    role,
                                                                                                }
                                                                                            )
                                                                                        }>
                                                                                        {instanceRoleLabel(
                                                                                            role
                                                                                        )}
                                                                                    </DropdownMenuItem>
                                                                                ))}
                                                                                <DropdownMenuItem
                                                                                    variant={
                                                                                        member.state ===
                                                                                        'enabled'
                                                                                            ? 'destructive'
                                                                                            : 'default'
                                                                                    }
                                                                                    onClick={() => {
                                                                                        if (
                                                                                            member.state ===
                                                                                            'enabled'
                                                                                        ) {
                                                                                            setMemberToDisable(
                                                                                                member
                                                                                            )
                                                                                            return
                                                                                        }
                                                                                        void handleUpdateMember(
                                                                                            member.userId,
                                                                                            {
                                                                                                state: 'enabled',
                                                                                            }
                                                                                        )
                                                                                    }}>
                                                                                    {member.state ===
                                                                                    'enabled'
                                                                                        ? m.access_state_disabled()
                                                                                        : m.access_state_enabled()}
                                                                                </DropdownMenuItem>
                                                                                {memoryCount(
                                                                                    member.userId
                                                                                ) > 0 ? (
                                                                                    <DropdownMenuItem
                                                                                        variant="destructive"
                                                                                        onClick={() =>
                                                                                            setMemoryToErase(
                                                                                                member
                                                                                            )
                                                                                        }>
                                                                                        {m.memory_member_delete()}
                                                                                    </DropdownMenuItem>
                                                                                ) : null}
                                                                            </DropdownMenuContent>
                                                                        </DropdownMenu>
                                                                    )}
                                                                </div>
                                                            }
                                                        />
                                                    </li>
                                                )
                                            })}
                                        </ul>
                                    </SettingsCard>
                                )}
                                <Dialog
                                    open={inviteOpen}
                                    onOpenChange={open => {
                                        if (pendingAction === null) setInviteOpen(open)
                                    }}>
                                    <DialogContent
                                        size="form"
                                        showCloseButton={pendingAction === null}>
                                        <DialogHeader>
                                            <DialogTitle>
                                                {m.access_invite_to_scope({
                                                    name: 'Postdot',
                                                })}
                                            </DialogTitle>
                                            <DialogDescription>
                                                {m.access_instance_invite_scope_description()}
                                            </DialogDescription>
                                        </DialogHeader>
                                        {error ? (
                                            <Alert variant="destructive">
                                                <AlertDescription>{error}</AlertDescription>
                                            </Alert>
                                        ) : null}
                                        {/* A form is form width, and both of its actions sit in
                                            the footer, as the API-key and channel forms do. */}
                                        <form
                                            noValidate
                                            className="grid gap-4"
                                            aria-label={m.access_invite_to_scope({
                                                name: 'Postdot',
                                            })}
                                            onSubmit={handleCreateInvitation}>
                                            <Field className="min-w-0 gap-1.5">
                                                <FieldLabel htmlFor="instance-access-email">
                                                    {m.access_invite_email()}
                                                </FieldLabel>
                                                <Input
                                                    id="instance-access-email"
                                                    type="email"
                                                    value={email}
                                                    onChange={event => setEmail(event.target.value)}
                                                    placeholder={m.access_invite_email_placeholder()}
                                                />
                                            </Field>
                                            {/* Same Cancel as the workspace invite (settings-30):
                                                the X alone left no named way out. */}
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
                                                    type="submit"
                                                    disabled={pendingAction !== null}>
                                                    <UserPlusRoundedIcon aria-hidden="true" />
                                                    {m.access_invite_button()}
                                                </Button>
                                            </DialogFooter>
                                        </form>
                                    </DialogContent>
                                </Dialog>
                                <Dialog
                                    open={memberToDisable !== null}
                                    onOpenChange={open => {
                                        if (!open && pendingAction === null) {
                                            setMemberToDisable(null)
                                        }
                                    }}>
                                    <DialogContent showCloseButton={pendingAction === null}>
                                        <DialogHeader className="pe-8">
                                            <DialogTitle>
                                                {memberToDisable
                                                    ? m.access_member_disable_title({
                                                          name: memberToDisable.name,
                                                      })
                                                    : ''}
                                            </DialogTitle>
                                            <DialogDescription>
                                                {memberToDisable
                                                    ? m.access_member_disable_description({
                                                          email: memberToDisable.email,
                                                      })
                                                    : ''}
                                            </DialogDescription>
                                        </DialogHeader>
                                        <DialogFooter>
                                            <Button
                                                disabled={pendingAction !== null}
                                                onClick={() => setMemberToDisable(null)}
                                                size="sm"
                                                type="button"
                                                variant="outline">
                                                {m.common_cancel()}
                                            </Button>
                                            <Button
                                                disabled={pendingAction !== null}
                                                onClick={() => {
                                                    if (memberToDisable === null) return
                                                    const targetUserId = memberToDisable.userId
                                                    void handleUpdateMember(targetUserId, {
                                                        state: 'disabled',
                                                    }).finally(() => setMemberToDisable(null))
                                                }}
                                                size="sm"
                                                type="button"
                                                variant="destructive">
                                                {m.access_member_disable_confirm()}
                                            </Button>
                                        </DialogFooter>
                                    </DialogContent>
                                </Dialog>
                            </SettingsSection>
                            {invitations === null || pendingInvitations.length > 0 ? (
                                <SettingsSection
                                    id="installation-invitations"
                                    title={m.access_pending_title()}>
                                    {invitations === null ? (
                                        <SettingsLoadingState label={m.access_instance_loading()} />
                                    ) : (
                                        <SettingsCard>
                                            <ul
                                                className="divide-y divide-border"
                                                aria-label={m.access_pending_title()}>
                                                {pendingInvitations.map(invitation => (
                                                    <li key={invitation.id}>
                                                        <SettingsRow
                                                            title={
                                                                createdInvitation?.invitation.id ===
                                                                invitation.id
                                                                    ? m.access_invitation_created_for(
                                                                          {
                                                                              email: invitation.targetEmail,
                                                                          }
                                                                      )
                                                                    : invitation.targetEmail
                                                            }
                                                            description={formatInvitationExpiry(
                                                                invitation.expiresAt,
                                                                locale
                                                            )}
                                                            control={
                                                                <DropdownMenu>
                                                                    <DropdownMenuTrigger
                                                                        render={
                                                                            <IconButton
                                                                                variant="ghost"
                                                                                size="icon-sm"
                                                                                label={m.people_actions(
                                                                                    {
                                                                                        name: invitation.targetEmail,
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
                                                                            disabled={
                                                                                pendingAction !==
                                                                                null
                                                                            }
                                                                            onClick={() =>
                                                                                setInvitationToRevoke(
                                                                                    invitation
                                                                                )
                                                                            }>
                                                                            {m.access_revoke_invitation()}
                                                                        </DropdownMenuItem>
                                                                    </DropdownMenuContent>
                                                                </DropdownMenu>
                                                            }
                                                        />
                                                        {createdInvitation?.invitation.id ===
                                                        invitation.id ? (
                                                            <div className="min-w-0 space-y-2 border-t border-border px-4 py-3">
                                                                <p className="text-xs text-muted-foreground">
                                                                    {m.access_invitation_copy_once()}
                                                                </p>
                                                                <SecretBox>
                                                                    {createdInvitation.link}
                                                                </SecretBox>
                                                                <CopyButton
                                                                    copiedLabel={m.access_copied()}
                                                                    failedLabel={m.access_copy_link_unavailable()}
                                                                    label={m.access_copy_link()}
                                                                    size="sm"
                                                                    text={createdInvitation.link}
                                                                />
                                                            </div>
                                                        ) : null}
                                                    </li>
                                                ))}
                                            </ul>
                                        </SettingsCard>
                                    )}
                                </SettingsSection>
                            ) : null}
                        </>
                    ) : null}
                </>
            )}
            <Dialog
                open={memoryToErase !== null}
                onOpenChange={open => {
                    if (!open && pendingAction === null) setMemoryToErase(null)
                }}>
                <DialogContent>
                    <DialogHeader>
                        <DialogTitle>
                            {m.memory_member_delete_title({ name: memoryToErase?.name ?? '' })}
                        </DialogTitle>
                        <DialogDescription>
                            {m.memory_member_delete_description({
                                count:
                                    memoryToErase === null ? 0 : memoryCount(memoryToErase.userId),
                            })}{' '}
                            {m.memory_search_erasure()}
                        </DialogDescription>
                    </DialogHeader>
                    <DialogFooter>
                        <DialogClose render={<Button type="button" variant="ghost" />}>
                            {m.common_cancel()}
                        </DialogClose>
                        <Button
                            type="button"
                            variant="destructive"
                            disabled={pendingAction !== null}
                            onClick={() => {
                                const member = memoryToErase
                                if (member === null) return
                                void runAction(`memory:${member.userId}`, async () => {
                                    await api.eraseAssistantMemories(member.userId)
                                    await queryClient.invalidateQueries({
                                        queryKey: ['assistant-memory-counts'],
                                    })
                                    setMemoryToErase(null)
                                })
                            }}>
                            {m.memory_member_delete()}
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>
            <Dialog
                open={invitationToRevoke !== null}
                onOpenChange={open => {
                    if (!open && pendingAction === null) setInvitationToRevoke(null)
                }}>
                <DialogContent showCloseButton={pendingAction === null}>
                    <DialogHeader className="pe-8">
                        <DialogTitle>
                            {invitationToRevoke ? m.access_invitation_revoke_title() : ''}
                        </DialogTitle>
                        <DialogDescription>
                            {invitationToRevoke
                                ? m.access_invitation_revoke_description({
                                      email: invitationToRevoke.targetEmail,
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
        </SettingsPage>
    )
}

function instanceRoleLabel(role: 'admin' | 'member') {
    return role === 'admin' ? m.access_role_admin() : m.access_role_member()
}

function formatInvitationExpiry(timestamp: number, locale: string) {
    return m.access_invitation_expires({
        date: formatDate(timestamp, getBrowserTimeZone(), locale),
    })
}

function accessErrorMessage(error: unknown) {
    if (error instanceof ApiError) {
        if (error.code === 'last_admin') return m.access_last_admin()
        if (error.code === 'self_membership_update') return m.access_self_membership_update()
        if (error.code === 'invalid_invitation') return m.access_invalid_invitation()
        if (error.code === 'invitation_not_pending') return m.access_invitation_not_pending()
    }
    return formatApiError(error)
}
