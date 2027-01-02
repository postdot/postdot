import { Badge } from '@postdot/ui/components/badge'
import { Button } from '@postdot/ui/components/button'
import { Field, FieldContent, FieldDescription, FieldTitle } from '@postdot/ui/components/field'
import { IconButton } from '@postdot/ui/components/icon-button'
import {
    Popover,
    PopoverClose,
    PopoverContent,
    PopoverTitle,
    PopoverTrigger,
} from '@postdot/ui/components/popover'
import { ScrollArea } from '@postdot/ui/components/scroll-area'
import { Skeleton } from '@postdot/ui/components/skeleton'
import { Switch } from '@postdot/ui/components/switch'
import { Tooltip, TooltipTrigger, TooltipContent } from '@postdot/ui/components/tooltip'
import { ArchiveIcon } from '@solar-icons/react/linear/archive'
import { ArrowLeftIcon } from '@solar-icons/react/linear/arrow-left'
import { ArrowRightUpIcon } from '@solar-icons/react/linear/arrow-right-up'
import { BellIcon } from '@solar-icons/react/linear/bell'
import { CheckIcon } from '@solar-icons/react/linear/check'
import { CloseIcon } from '@solar-icons/react/linear/close'
import { SettingsIcon } from '@solar-icons/react/linear/settings'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate } from '@tanstack/react-router'
import { useEffect, useId, useRef, useState } from 'react'

import { useAssistantWorkspace } from '@/components/assistant-workspace-context'
import { FaceOf } from '@/components/dot-face'
import { EmptyState } from '@/components/empty-state'
import { ChannelAvatar } from '@/components/identity-visuals'
import {
    api,
    ApiError,
    formatApiError,
    type Notification,
    type NotificationInbox as NotificationInboxState,
    type NotificationPreference,
    type Project,
} from '@/lib/api'
import { unwrap } from '@/lib/api-transport'
import { formatProjectDateTime } from '@/lib/date-time'
import { useDots, yourBotsLabel } from '@/lib/dots'
import { useLanguage } from '@/lib/i18n'
import { formatMessageNumber } from '@/lib/message-number'
import {
    notificationChannelSummary,
    notificationContent,
    notificationWebhookPausedCopy,
    notificationOutcome,
    notificationOutcomeCopy,
    notificationPersonalCopy,
} from '@/lib/notification-content'
import {
    groupNotifications,
    notificationChannels,
    notificationSection,
    notificationTime,
    type NotificationGroup,
} from '@/lib/notification-groups'
import { notificationQueryKeys } from '@/lib/project-query-keys'
import { subscribeUserRealtimeStatus } from '@/lib/project-realtime'
import { publicationIdentityLabel } from '@/lib/publication-identity'
import { sharedAssistant, sharedAssistantKey } from '@/lib/shared-assistant'
import { playSoundCue, sendBrowserNotification } from '@/lib/sound-cues'
import * as m from '@/paraglide/messages.js'
import type { Locale } from '@/paraglide/runtime.js'

import { NotificationEmailPreferences } from './notification-email-preferences'
import { SoundNotificationPreferenceFields } from './sound-notification-preferences'

interface NotificationInboxProps {
    readonly projectId: string | null
    readonly projects: readonly Project[]
}

type NotificationPanel = 'inbox' | 'preferences'

/**
 * Escape closes the panel wherever focus sits inside it. The popover's own
 * dismissal depends on the focused element, so the panel handles the key
 * itself: Tabbing into the panel must never strand it open.
 */
export function closePanelOnEscape(event: { readonly key: string }, onClose: () => void): void {
    if (event.key === 'Escape') onClose()
}

export const MENTIONS_FALLBACK_INTERVAL_MS = 30_000

/**
 * Mentions refresh by realtime first. Polling is only a gentle fallback
 * while realtime is disconnected and the tab is visible, and it never
 * runs in the background.
 */
export function mentionsRefetchInterval(args: {
    readonly sseConnected: boolean
    readonly tabVisible: boolean
}): number | false {
    return !args.sseConnected && args.tabVisible ? MENTIONS_FALLBACK_INTERVAL_MS : false
}

export function NotificationInbox({ projectId, projects }: NotificationInboxProps) {
    const { locale } = useLanguage()
    const workspace = useAssistantWorkspace()
    const [sseConnected, setSseConnected] = useState(false)
    const [tabVisible, setTabVisible] = useState(
        () => typeof document === 'undefined' || document.visibilityState !== 'hidden'
    )
    const mentions = useQuery({
        queryKey: [...sharedAssistantKey, 'inbox', workspace.userId],
        enabled: workspace.sharedEnabled,
        queryFn: ({ signal }) => sharedAssistant.inbox.get({ fetch: { signal } }).then(unwrap),
        retry: false,
        refetchInterval: () => mentionsRefetchInterval({ sseConnected, tabVisible }),
        refetchIntervalInBackground: false,
    })
    const mentionInbox = workspace.sharedEnabled && !mentions.isError ? mentions.data : undefined
    const queryClient = useQueryClient()
    const navigate = useNavigate()

    useEffect(() => {
        const onVisibility = () => setTabVisible(document.visibilityState !== 'hidden')
        document.addEventListener('visibilitychange', onVisibility)
        return () => document.removeEventListener('visibilitychange', onVisibility)
    }, [])

    // Realtime drives mention refresh through the bridge's single user
    // connection, which invalidates the shared-assistant inbox directly.
    // This panel only tracks that connection's status for its fallback.
    useEffect(
        () => subscribeUserRealtimeStatus(status => setSseConnected(status === 'connected')),
        []
    )
    const [now, setNow] = useState(Date.now)
    const [openingId, setOpeningId] = useState<string | null>(null)
    const [subjectError, setSubjectError] = useState<{ id: string; message: string } | null>(null)
    const [open, setOpen] = useState(false)
    const [panel, setPanel] = useState<NotificationPanel>('inbox')
    const [workingId, setWorkingId] = useState<string | null>(null)
    const [workingPreferenceKind, setWorkingPreferenceKind] = useState<
        NotificationPreference['kind'] | null
    >(null)
    const [actionError, setActionError] = useState<string | null>(null)

    // The bell badge must be informed before the popover opens. The user
    // realtime bridge invalidates this active query when a notification lands.
    const inboxQuery = useQuery<NotificationInboxState>({
        queryKey: notificationQueryKeys.inbox(projectId),
        queryFn: () => api.listUserNotifications(projectId, { limit: 25 }),
        staleTime: Number.POSITIVE_INFINITY,
        retry: false,
        refetchOnWindowFocus: false,
        refetchOnReconnect: false,
    })

    const preferencesQuery = useQuery<{ preferences: NotificationPreference[] }>({
        queryKey: ['notification-preferences', 'user'],
        queryFn: () => api.listUserNotificationPreferences(),
        enabled: panel === 'preferences',
        staleTime: Number.POSITIVE_INFINITY,
        retry: false,
        refetchOnWindowFocus: false,
        refetchOnReconnect: false,
    })

    useEffect(() => {
        setPanel('inbox')
        setActionError(null)
        setSubjectError(null)
    }, [projectId])

    useEffect(() => {
        if (!open) return
        setNow(Date.now())
        const timer = window.setInterval(() => setNow(Date.now()), 30_000)
        return () => window.clearInterval(timer)
    }, [open])

    // Escape closes the panel wherever focus sits inside it
    // (onboarding-12). The popover's own dismissal does not fire reliably
    // once focus has Tabbed into the panel, and a React handler on the
    // popup can be swallowed before it runs, so while the panel is open
    // a capture-phase listener at the document closes it when the key
    // lands inside the panel. Portaled layers opened from the panel
    // live outside it, so their Escape still closes only themselves.
    useEffect(() => {
        if (!open) return
        function onKeyDown(event: KeyboardEvent) {
            if (event.key !== 'Escape') return
            const target = event.target
            if (
                target instanceof Element &&
                target.closest('[data-slot="popover-content"]') !== null
            ) {
                event.stopPropagation()
                setOpen(false)
            }
        }
        document.addEventListener('keydown', onKeyDown, true)
        return () => document.removeEventListener('keydown', onKeyDown, true)
    }, [open])

    const openSubject = async (notification: Notification) => {
        if (
            openingId !== null ||
            notification.projectId === null ||
            notification.subject.type !== 'publication'
        )
            return
        setOpeningId(notification.id)
        setSubjectError(null)
        try {
            await api.getPublicationEditor(notification.projectId, notification.subject.id)
            await navigate({
                to: '/dashboard/projects/$projectId/publications/$publicationId',
                params: {
                    projectId: notification.projectId,
                    publicationId: notification.subject.id,
                },
                search: { from: undefined, date: undefined, view: undefined },
            })
            setOpen(false)
        } catch (error) {
            setSubjectError({
                id: notification.id,
                message:
                    error instanceof ApiError && (error.status === 403 || error.status === 404)
                        ? m.notifications_subject_unavailable()
                        : formatApiError(error),
            })
        } finally {
            setOpeningId(null)
        }
    }

    const updatePreference = async (preference: NotificationPreference, inAppEnabled: boolean) => {
        if (preference.inAppEnabled === inAppEnabled) return

        setWorkingPreferenceKind(preference.kind)
        setActionError(null)
        try {
            const updated = await api.updateUserNotificationPreference(
                preference.kind,
                inAppEnabled
            )
            queryClient.setQueryData<{ preferences: NotificationPreference[] }>(
                ['notification-preferences', 'user'],
                current =>
                    current === undefined
                        ? current
                        : {
                              preferences: current.preferences.map(item =>
                                  item.kind === updated.kind ? updated : item
                              ),
                          }
            )
        } catch (caughtError) {
            setActionError(formatApiError(caughtError))
            await preferencesQuery.refetch().catch(() => undefined)
        } finally {
            setWorkingPreferenceKind(null)
        }
    }

    const applyToGroup = async (group: NotificationGroup, action: 'read' | 'archive') => {
        setWorkingId(group.notification.id)
        setActionError(null)
        try {
            for (const member of group.members) {
                if (action === 'read' && member.readAt !== null) continue
                const updated = await (action === 'read'
                    ? api.markUserNotificationRead(member.id)
                    : api.archiveUserNotification(member.id))
                queryClient.setQueryData<NotificationInboxState>(
                    notificationQueryKeys.inbox(projectId),
                    current => {
                        if (current === undefined) return current
                        const previous = current.notifications.find(item => item.id === member.id)
                        const decrement = previous?.readAt === null ? 1 : 0
                        return {
                            ...current,
                            notifications:
                                action === 'archive'
                                    ? current.notifications.filter(item => item.id !== member.id)
                                    : current.notifications.map(item =>
                                          item.id === member.id ? { ...item, ...updated } : item
                                      ),
                            unreadCount: Math.max(0, current.unreadCount - decrement),
                            totalUnreadCount: Math.max(0, current.totalUnreadCount - decrement),
                        }
                    }
                )
            }
        } catch (error) {
            setActionError(formatApiError(error))
            await inboxQuery.refetch().catch(() => undefined)
        } finally {
            setWorkingId(null)
        }
    }

    const retry = async (group: NotificationGroup) => {
        setWorkingId(group.notification.id)
        setActionError(null)
        try {
            const publications = new Map(
                group.members
                    .filter(item => item.context?.canRetry)
                    .map(item => [item.subject.id, item])
            )
            for (const member of publications.values()) {
                await api.retryFailedPublication(member.context!.projectId, member.subject.id)
            }
            await inboxQuery.refetch()
        } catch (error) {
            setActionError(formatApiError(error))
            await inboxQuery.refetch().catch(() => undefined)
        } finally {
            setWorkingId(null)
        }
    }

    const inbox = inboxQuery.data
    const preferences = preferencesQuery.data?.preferences ?? null
    // The bell follows the visible context. A project page should not show a
    // global count whose items are intentionally hidden until the user opens
    // the instance-wide inbox without a project selected.
    const dots = useDots(workspace.enabled)
    // The one on screen is being read.
    const callingDots = (dots.data?.dots ?? []).filter(
        dot =>
            (dot.unread !== null || dot.waitingCards > 0) &&
            !(workspace.showDot && workspace.dotId === dot.id)
    )
    const unreadCount =
        callingDots.length +
        (mentionInbox?.unread ?? 0) +
        (projectId === null ? (inbox?.totalUnreadCount ?? 0) : (inbox?.unreadCount ?? 0))
    // A new arrival earns one soft cue, and a browser alert while hidden.
    // The first load and navigation across project/global scopes only reset the
    // baseline, so opening Studio or switching to Settings never chimes.
    const previousUnread = useRef<{ readonly scope: string | null; readonly count: number } | null>(
        null
    )
    useEffect(() => {
        if (inboxQuery.isPending || inboxQuery.isPlaceholderData || inbox === undefined) return
        const previous = previousUnread.current
        if (previous !== null && previous.scope === projectId && unreadCount > previous.count) {
            playSoundCue('notification')
            sendBrowserNotification(m.notification_new_title(), m.notification_new_body())
        }
        previousUnread.current = { scope: projectId, count: unreadCount }
    }, [inbox, inboxQuery.isPending, inboxQuery.isPlaceholderData, projectId, unreadCount])
    const notifications = inbox?.notifications ?? []
    const groups = groupNotifications(notifications)
    const zoneFor = (notification: Notification) =>
        projects.find(
            project =>
                project.id === notification.context?.projectId ||
                project.id === notification.projectId
        )?.timeZone ?? 'UTC'
    const sections = new Set(
        groups.map(group =>
            notificationSection(group.notification.createdAt, zoneFor(group.notification), now)
        )
    )
    const loading = inboxQuery.isPending || inboxQuery.isFetching
    const preferencesLoading = preferencesQuery.isPending || preferencesQuery.isFetching
    const queryError = panel === 'inbox' ? inboxQuery.error : preferencesQuery.error
    const error =
        actionError ??
        (queryError === null || queryError === undefined ? null : formatApiError(queryError))

    const handleOpenChange = (nextOpen: boolean) => {
        setOpen(nextOpen)
        if (nextOpen) {
            setPanel('inbox')
            void inboxQuery.refetch()
            if (workspace.sharedEnabled) void mentions.refetch()
        }
    }

    return (
        <>
            <Popover modal={false} open={open} onOpenChange={handleOpenChange}>
                <PopoverTrigger
                    render={
                        <IconButton
                            label={
                                unreadCount === 0
                                    ? m.notifications_open()
                                    : m.notifications_open_unread({
                                          count: formatMessageNumber(unreadCount),
                                      })
                            }
                            className="relative"
                            size="icon-sm"
                            variant="ghost"
                        />
                    }>
                    <BellIcon aria-hidden="true" />
                    {unreadCount > 0 ? (
                        <span
                            aria-hidden="true"
                            className="absolute top-0.5 end-0.5 flex min-w-3.5 translate-x-1/4 -translate-y-1/4 items-center justify-center rounded-[4px] bg-highlight px-1 text-[0.6rem] leading-3.5 font-bold text-highlight-foreground ring-2 ring-surface-background tabular-nums rtl:-translate-x-1/4">
                            {unreadCount > 99 ? '99+' : unreadCount}
                        </span>
                    ) : null}
                </PopoverTrigger>

                <PopoverContent
                    padded={false}
                    align="end"
                    className="flex w-[min(26rem,calc(100vw-1rem))] flex-col sm:w-[26rem]"
                    onKeyDown={event => closePanelOnEscape(event, () => setOpen(false))}>
                    <div className="flex items-center justify-between gap-3 border-b border-border/60 px-4 py-3">
                        <div className="flex min-w-0 items-center gap-2">
                            <PopoverTitle>
                                {panel === 'inbox'
                                    ? m.notifications_title()
                                    : m.notifications_preferences()}
                            </PopoverTitle>
                            {panel === 'inbox' && unreadCount > 0 ? (
                                <Badge variant="secondary">
                                    {m.notifications_unread({
                                        count: unreadCount,
                                    })}
                                </Badge>
                            ) : null}
                        </div>
                        <div className="flex shrink-0 items-center gap-1">
                            <IconButton
                                label={
                                    panel === 'inbox'
                                        ? m.notifications_preferences_open()
                                        : m.notifications_back()
                                }
                                size="icon-sm"
                                variant="ghost"
                                onClick={() => {
                                    if (panel === 'inbox') {
                                        setPanel('preferences')
                                    } else {
                                        setPanel('inbox')
                                        void inboxQuery.refetch()
                                    }
                                }}>
                                {panel === 'inbox' ? (
                                    <SettingsIcon aria-hidden="true" />
                                ) : (
                                    <ArrowLeftIcon aria-hidden="true" />
                                )}
                            </IconButton>

                            <PopoverClose
                                render={
                                    <IconButton
                                        label={m.common_close()}
                                        size="icon-sm"
                                        variant="ghost"
                                    />
                                }>
                                <CloseIcon aria-hidden="true" />
                            </PopoverClose>
                        </div>
                    </div>

                    {error !== null ? (
                        <div
                            className="mx-3 mb-3 flex items-center justify-between gap-3 rounded-md bg-state-failed/10 px-3 py-2.5 text-sm text-state-failed"
                            role="alert">
                            <span>{error}</span>
                            <Button
                                className="shrink-0"
                                disabled={loading || preferencesLoading}
                                size="sm"
                                variant="ghost"
                                onClick={() =>
                                    void (panel === 'inbox'
                                        ? inboxQuery.refetch()
                                        : preferencesQuery.refetch())
                                }>
                                {m.common_try_again()}
                            </Button>
                        </div>
                    ) : null}

                    {panel === 'inbox' ? (
                        <ScrollArea className="max-h-[min(36rem,calc(100dvh-5rem))]">
                            {callingDots.length === 0 ? null : (
                                <ul
                                    aria-label={yourBotsLabel()}
                                    className="border-b border-border/60 px-3 py-2">
                                    {callingDots.map(dot => (
                                        <li key={dot.id}>
                                            <button
                                                type="button"
                                                className="flex w-full items-start gap-2.5 rounded-md p-2 text-start text-sm hover:bg-surface-hover"
                                                onClick={() => {
                                                    setOpen(false)
                                                    void navigate({
                                                        to: '/dashboard/bots/$dotId',
                                                        params: { dotId: dot.id },
                                                        search:
                                                            dot.unread === null
                                                                ? {}
                                                                : { line: dot.unread.lineId },
                                                    })
                                                }}>
                                                <FaceOf dot={dot} className="mt-0.5" />
                                                <span className="min-w-0">
                                                    <span className="block font-medium">
                                                        {dot.unread !== null &&
                                                        dot.unread.text !== ''
                                                            ? m.dot_bell_wrote_label({
                                                                  name: dot.name,
                                                              })
                                                            : m.dot_bell_waits_label({
                                                                  name: dot.name,
                                                              })}
                                                    </span>
                                                    {dot.unread === null ? null : (
                                                        <span
                                                            dir="auto"
                                                            className="line-clamp-2 text-muted-foreground">
                                                            {dot.unread.text}
                                                        </span>
                                                    )}
                                                </span>
                                            </button>
                                        </li>
                                    ))}
                                </ul>
                            )}
                            {mentionInbox?.notices.length ? (
                                <section
                                    aria-label={m.shared_mentions()}
                                    className="border-b border-border/60 px-3 py-2">
                                    <h3 className="px-2 py-1 text-xs font-medium text-muted-foreground">
                                        {m.shared_mentions()}
                                    </h3>
                                    <ul className="space-y-1">
                                        {mentionInbox.notices.map(notice => (
                                            <li key={notice.messageId}>
                                                <button
                                                    type="button"
                                                    className={`w-full rounded-md p-2 text-start text-sm hover:bg-surface-hover ${notice.readAt === null ? 'font-medium' : ''}`}
                                                    onClick={() => {
                                                        setOpen(false)
                                                        workspace.selectSharedConversation(
                                                            notice.conversationId,
                                                            notice.messageId
                                                        )
                                                        void workspace.showAssistant()
                                                        void sharedAssistant.inbox.read
                                                            .post({
                                                                conversationId:
                                                                    notice.conversationId,
                                                                position: notice.position,
                                                            })
                                                            .then(() => mentions.refetch())
                                                    }}>
                                                    {m.shared_notice({
                                                        title: notice.conversationTitle,
                                                    })}
                                                </button>
                                            </li>
                                        ))}
                                    </ul>
                                </section>
                            ) : null}
                            {loading && inbox === undefined ? (
                                <NotificationLoadingState />
                            ) : notifications.length === 0 &&
                              callingDots.length === 0 &&
                              !mentionInbox?.notices.length ? (
                                <EmptyState
                                    className="py-10"
                                    description={null}
                                    illustration="notifications"
                                    illustrationClassName="w-32"
                                    title={m.notifications_empty()}
                                />
                            ) : (
                                <ul className="divide-y divide-border/50">
                                    {groups.map((group, index) => {
                                        const notification = group.notification
                                        const timeZone = zoneFor(notification)
                                        const section = notificationSection(
                                            notification.createdAt,
                                            timeZone,
                                            now
                                        )
                                        const previous = groups[index - 1]?.notification
                                        const showSection =
                                            sections.size > 1 &&
                                            (previous === undefined ||
                                                notificationSection(
                                                    previous.createdAt,
                                                    zoneFor(previous),
                                                    now
                                                ) !== section)
                                        return (
                                            <NotificationItem
                                                key={notification.id}
                                                group={group}
                                                section={showSection ? section : null}
                                                disabled={workingId !== null}
                                                locale={locale}
                                                timeZone={timeZone}
                                                now={now}
                                                opening={openingId === notification.id}
                                                navigationDisabled={openingId !== null}
                                                subjectError={
                                                    subjectError?.id === notification.id
                                                        ? subjectError.message
                                                        : null
                                                }
                                                onOpen={openSubject}
                                                onClose={() => setOpen(false)}
                                                onArchive={() => applyToGroup(group, 'archive')}
                                                onMarkRead={() => applyToGroup(group, 'read')}
                                                onRetry={() => retry(group)}
                                            />
                                        )
                                    })}
                                </ul>
                            )}
                        </ScrollArea>
                    ) : (
                        <>
                            <NotificationPreferencesPanel
                                loading={preferencesLoading}
                                preferences={preferences}
                                workingKind={workingPreferenceKind}
                                onChange={updatePreference}
                            />
                            <SoundNotificationPreferenceFields />
                            <NotificationEmailPreferences
                                key={projectId}
                                onNavigate={() => setOpen(false)}
                                projectId={projectId}
                                projectName={
                                    projects.find(project => project.id === projectId)?.name ?? null
                                }
                            />
                        </>
                    )}
                </PopoverContent>
            </Popover>
        </>
    )
}

function NotificationItem({
    disabled,
    locale,
    group,
    section,
    timeZone,
    now,
    onArchive,
    onMarkRead,
    onRetry,
    onOpen,
    onClose,
    opening,
    navigationDisabled,
    subjectError,
}: {
    readonly group: NotificationGroup
    readonly section: 'today' | 'yesterday' | 'earlier' | null
    readonly timeZone: string
    readonly now: number
    readonly opening: boolean
    readonly navigationDisabled: boolean
    readonly subjectError: string | null
    readonly onOpen: (notification: Notification) => Promise<void>
    readonly onClose: () => void
    readonly disabled: boolean
    readonly locale: Locale
    readonly onArchive: () => Promise<void>
    readonly onMarkRead: () => Promise<void>
    readonly onRetry: () => Promise<void>
}) {
    const rowRef = useRef<HTMLDivElement>(null)
    const timeTooltipId = useId()
    const [expanded, setExpanded] = useState(false)
    const notification = group.notification
    const unread = group.members.some(item => item.readAt === null)
    const context = notification.context
    const content = notificationContent(notification, locale)
    const title = context ? publicationIdentityLabel(context) : content.title
    const channels = notificationChannels(group)
    const webhookPausedCopy = notificationWebhookPausedCopy(notification, locale)
    const personalCopy = context ? notificationPersonalCopy(notification, locale) : null
    const canOpen =
        notification.projectId !== null &&
        (context != null ||
            notification.subject.type === 'publication' ||
            notification.subject.type === 'channel' ||
            notification.subject.type === 'webhook_subscription')
    const sectionLabels = {
        today: m.notifications_today,
        yesterday: m.notifications_yesterday,
        earlier: m.notifications_earlier,
    }

    return (
        <li className="min-w-0">
            {section !== null ? (
                <h3 className="bg-muted/30 px-4 py-1.5 text-xs font-medium text-muted-foreground">
                    {sectionLabels[section]()}
                </h3>
            ) : null}
            <div
                data-notification-row
                ref={rowRef}
                className={`group relative flex items-start gap-3 px-4 py-3 transition-colors hover:bg-muted/50 focus-within:bg-muted/50 ${
                    unread ? 'bg-primary/[0.04]' : ''
                }`}>
                <div
                    className="mt-0.5 flex size-7 shrink-0 items-center justify-center"
                    aria-hidden="true">
                    {channels.length === 0 ? (
                        <span className="flex size-7 items-center justify-center rounded-md bg-muted">
                            <BellIcon className="size-4 text-muted-foreground" />
                        </span>
                    ) : (
                        <ChannelAvatar
                            channel={{
                                ...channels[0]!,
                                profileId: channels[0]!.profileId ?? '',
                            }}
                            size="sm"
                        />
                    )}
                </div>
                <div className="min-w-0 flex-1">
                    <button
                        type="button"
                        aria-expanded={expanded}
                        className="block w-full rounded-sm text-start outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        onClick={() => setExpanded(current => !current)}>
                        <p
                            className={`text-sm font-medium ${
                                expanded ? 'break-words whitespace-normal' : 'truncate'
                            } ${unread ? 'text-foreground' : 'text-muted-foreground'}`}>
                            {title}
                        </p>
                    </button>
                    <div className="mt-1 flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-xs leading-5 text-muted-foreground">
                        {personalCopy !== null ? (
                            <span className="min-w-0 break-words">{personalCopy}</span>
                        ) : channels.length > 0 ? (
                            <span className="min-w-0 break-words">
                                {notificationOutcomeCopy(
                                    notification,
                                    notificationChannelSummary(
                                        channels.map(channel => channel.name),
                                        locale
                                    ),
                                    locale
                                )}
                            </span>
                        ) : null}
                        {webhookPausedCopy !== null ? (
                            <span className="min-w-0 break-words">{webhookPausedCopy}</span>
                        ) : null}
                        <Tooltip>
                            <TooltipTrigger
                                render={
                                    <time
                                        tabIndex={0}
                                        aria-describedby={timeTooltipId}
                                        className="relative z-10 cursor-default rounded-sm whitespace-nowrap text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
                                        dateTime={new Date(notification.createdAt).toISOString()}
                                    />
                                }>
                                {notificationTime(notification.createdAt, timeZone, locale, now)}
                            </TooltipTrigger>
                            <TooltipContent container={rowRef} role="tooltip" id={timeTooltipId}>
                                {formatProjectDateTime(notification.createdAt, timeZone, locale)}
                            </TooltipContent>
                        </Tooltip>
                    </div>
                    {notification.kind === 'backup_failed' ? (
                        // The page says why, in this language, and what to do about it.
                        <Link
                            className="mt-1 inline-block rounded-sm text-xs underline underline-offset-2 outline-none focus-visible:ring-2 focus-visible:ring-ring"
                            onClick={onClose}
                            to="/dashboard/settings/backups">
                            {m.installation_backups_title()}
                        </Link>
                    ) : expanded && notification.body ? (
                        <p className="mt-2 rounded-md bg-muted/40 px-2.5 py-2 text-xs leading-5 break-words text-foreground/90">
                            {notification.body}
                        </p>
                    ) : null}
                    {notification.kind === 'publication_failed' &&
                    group.members.some(item => item.context?.canRetry) ? (
                        <div className="mt-2">
                            <Button
                                size="xs"
                                variant="secondary"
                                disabled={disabled}
                                onClick={() => void onRetry()}>
                                {notificationOutcome(notification) === 'late'
                                    ? m.composer_publish_now_label()
                                    : m.common_retry()}
                            </Button>
                        </div>
                    ) : null}
                    {subjectError !== null ? (
                        <p role="alert" className="mt-1 text-xs text-state-failed">
                            {subjectError}
                        </p>
                    ) : null}
                </div>
                <div className="flex shrink-0 items-center gap-0.5 self-center">
                    <div className="flex items-center gap-0.5 opacity-100 transition-opacity [@media(hover:hover)]:opacity-0 group-hover:opacity-100 group-focus-within:opacity-100">
                        {unread ? (
                            <IconButton
                                label={m.notifications_mark_as_read({ title })}
                                disabled={disabled}
                                size="icon-xs"
                                variant="ghost"
                                onClick={() => void onMarkRead()}>
                                <CheckIcon aria-hidden="true" />
                            </IconButton>
                        ) : null}
                        <IconButton
                            label={m.notifications_archive_item({ title })}
                            disabled={disabled}
                            size="icon-xs"
                            variant="ghost"
                            onClick={() => void onArchive()}>
                            <ArchiveIcon aria-hidden="true" />
                        </IconButton>
                    </div>
                    {canOpen ? (
                        notification.subject.type === 'webhook_subscription' ? (
                            <Link
                                className="inline-flex size-7 items-center justify-center rounded-md text-muted-foreground/70 transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
                                aria-label={m.notifications_open_webhook_settings()}
                                to="/dashboard/projects/$projectId/settings"
                                params={{ projectId: notification.projectId! }}
                                hash="project-webhooks"
                                onClick={onClose}>
                                <ArrowRightUpIcon aria-hidden="true" className="size-4" />
                            </Link>
                        ) : notification.subject.type === 'channel' ? (
                            <Link
                                className="inline-flex size-7 items-center justify-center rounded-md text-muted-foreground/70 transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
                                aria-label={m.nav_channels()}
                                to="/dashboard/projects/$projectId/channels"
                                params={{ projectId: notification.projectId! }}
                                onClick={onClose}>
                                <ArrowRightUpIcon aria-hidden="true" className="size-4" />
                            </Link>
                        ) : context ? (
                            <Link
                                className="inline-flex size-7 items-center justify-center rounded-md text-muted-foreground/70 transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
                                aria-label={m.notifications_open_subject({ title })}
                                to="/dashboard/projects/$projectId/posts/$postId"
                                params={{
                                    projectId: context.projectId,
                                    postId: context.postId,
                                }}
                                onClick={onClose}>
                                <ArrowRightUpIcon aria-hidden="true" className="size-4" />
                            </Link>
                        ) : (
                            <Link
                                className="inline-flex size-7 items-center justify-center rounded-md text-muted-foreground/70 transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
                                aria-label={m.notifications_open_subject({ title })}
                                aria-busy={opening}
                                aria-disabled={navigationDisabled}
                                to="/dashboard/projects/$projectId/publications/$publicationId"
                                params={{
                                    projectId: notification.projectId!,
                                    publicationId: notification.subject.id,
                                }}
                                search={{ from: undefined, date: undefined, view: undefined }}
                                onClick={event => {
                                    event.preventDefault()
                                    if (!navigationDisabled) void onOpen(notification)
                                }}>
                                <ArrowRightUpIcon aria-hidden="true" className="size-4" />
                            </Link>
                        )
                    ) : null}
                </div>
            </div>
        </li>
    )
}

function NotificationLoadingState() {
    // The read is announced by this container's own label, so the panel keeps one
    // status element a person or a locator can name; a second, hidden live region
    // would only repeat it. The rows inside are the shared skeleton.
    return (
        <div aria-label={m.notifications_loading()} className="grid gap-2" role="status">
            {[0, 1, 2].map(item => (
                <div className="rounded-md bg-muted px-3.5 py-3" key={item}>
                    <div className="flex gap-3">
                        <div
                            aria-hidden="true"
                            className="mt-1.5 size-2 shrink-0 rounded-full bg-muted-foreground/25"
                        />
                        <div className="grid flex-1 gap-2">
                            <Skeleton className="h-4 w-2/3 bg-muted-foreground/15" />
                            <Skeleton className="h-3 w-full bg-muted-foreground/10" />
                            <Skeleton className="h-3 w-1/3 bg-muted-foreground/10" />
                        </div>
                    </div>
                </div>
            ))}
        </div>
    )
}

function NotificationPreferencesPanel({
    loading,
    onChange,
    preferences,
    workingKind,
}: {
    readonly loading: boolean
    readonly onChange: (preference: NotificationPreference, inAppEnabled: boolean) => Promise<void>
    readonly preferences: readonly NotificationPreference[] | null
    readonly workingKind: NotificationPreference['kind'] | null
}) {
    if (loading && preferences === null) {
        return (
            <div
                aria-label={m.notifications_loading_preferences()}
                className="grid gap-2 px-3 pb-3"
                role="status">
                {[0, 1, 2].map(item => (
                    <Skeleton className="h-[4.75rem] rounded-md" key={item} />
                ))}
            </div>
        )
    }

    if (preferences === null) return null

    return (
        <div
            className="grid gap-2 px-3 pb-3"
            data-notification-preferences="true"
            role="group"
            aria-label={m.notifications_preferences_label()}>
            {preferences.map(preference => {
                const copy = preferenceCopy(preference.kind)
                return (
                    <Field
                        className="rounded-md bg-surface-raised px-3.5 py-3 shadow-field"
                        key={preference.kind}
                        orientation="horizontal">
                        <FieldContent>
                            <FieldTitle>{copy.label}</FieldTitle>
                            <FieldDescription>{copy.description}</FieldDescription>
                        </FieldContent>
                        <Switch
                            aria-label={`${copy.label}: ${preference.inAppEnabled ? m.notification_enabled() : m.notification_disabled()}`}
                            checked={preference.inAppEnabled}
                            disabled={workingKind === preference.kind}
                            onCheckedChange={checked => void onChange(preference, checked)}
                        />
                    </Field>
                )
            })}
        </div>
    )
}

function preferenceCopy(kind: NotificationPreference['kind']) {
    if (kind === 'publication_published') {
        return {
            label: m.notification_published_preference(),
            description: m.notification_published_preference_description(),
        }
    }
    if (kind === 'publication_failed') {
        return {
            label: m.notification_failed_preference(),
            description: m.notification_failed_preference_description(),
        }
    }
    if (kind === 'webhook_paused') {
        return {
            label: m.notification_webhook_paused_preference(),
            description: m.notification_webhook_paused_preference_description(),
        }
    }
    if (kind === 'approval_waiting') {
        return {
            label: m.notification_approval_preference(),
            description: m.notification_approval_preference_description(),
        }
    }
    if (kind === 'manual_due') {
        return {
            label: m.notification_manual_due_preference(),
            description: m.notification_manual_due_preference_description(),
        }
    }
    if (kind === 'client_review_decided') {
        return {
            label: m.notification_client_review_preference(),
            description: m.notification_client_review_preference_description(),
        }
    }
    return {
        label: m.notification_ambiguous_preference(),
        description: m.notification_ambiguous_preference_description(),
    }
}
