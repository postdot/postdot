import { isLatePost } from '@postdot/core'
import { Button } from '@postdot/ui/components/button'
import {
    Dialog,
    DialogClose,
    DialogContent,
    DialogDescription,
    DialogTitle,
} from '@postdot/ui/components/dialog'
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuSeparator,
    DropdownMenuTrigger,
} from '@postdot/ui/components/dropdown-menu'
import { IconButton } from '@postdot/ui/components/icon-button'
import { Skeleton, SkeletonRegion } from '@postdot/ui/components/skeleton'
import { toast } from '@postdot/ui/components/toast'
import { cn } from '@postdot/ui/lib/utils'
import { CheckIcon } from '@solar-icons/react/linear/check'
import { ClipboardCheckIcon } from '@solar-icons/react/linear/clipboard-check'
import { CloseIcon } from '@solar-icons/react/linear/close'
import { CopyIcon } from '@solar-icons/react/linear/copy'
import { DocumentTextIcon } from '@solar-icons/react/linear/document-text'
import { EyeIcon } from '@solar-icons/react/linear/eye'
import { ForbiddenIcon } from '@solar-icons/react/linear/forbidden'
import { LinkIcon } from '@solar-icons/react/linear/link'
import { MenuDotsVerticalIcon } from '@solar-icons/react/linear/menu-dots-vertical'
import { PenIcon } from '@solar-icons/react/linear/pen'
import { RestartIcon } from '@solar-icons/react/linear/restart'
import { TrashBinMinimalisticIcon } from '@solar-icons/react/linear/trash-bin-minimalistic'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { useState } from 'react'

import { PublicationStatus, formatSchedule } from '@/components/dashboard-publication-parts'
import { ChannelAvatar } from '@/components/identity-visuals'
import { PostCancellationDialog } from '@/components/post-cancellation-dialog'
import { PostChannelPreview } from '@/components/post-composer/post-channel-preview'
import { PostDeletionDialog } from '@/components/post-deletion-dialog'
import {
    RemoteRemovalMenuItem,
    usePublicationRemoteRemoval,
} from '@/components/publication-remote-removal-dialog'
import { ReconnectChannelLink, useFailedForConnection } from '@/components/reconnect-channel-link'
import {
    api,
    formatApiError,
    type Channel,
    type PublicationEditorState,
    type PublicationSummary,
} from '@/lib/api'
import { copyToClipboard } from '@/lib/clipboard'
import { useProjectDashboard } from '@/lib/dashboard-context'
import { formatProjectTime, getZonedDateTimeParts } from '@/lib/date-time'
import { useLanguage } from '@/lib/i18n'
import { loadPostPublications } from '@/lib/post-publications'
import {
    useProjectPostPolicy,
    useProjectPublicationActions,
    useTrashedPosts,
} from '@/lib/project-publication-actions'
import { projectQueryKeys } from '@/lib/project-realtime'
import { refreshPublicationResources } from '@/lib/project-resources'
import { publicationIdentityLabel } from '@/lib/publication-identity'
import {
    canEditPublication,
    canRecordManualPublication,
    manualPublicationTimestamps,
    showsBothManualTimes,
} from '@/lib/publication-lifecycle'
import * as m from '@/paraglide/messages.js'

import { PublicationCadenceStatus } from './publication-cadence-status'

type ChannelIdentity = Pick<Channel, 'id' | 'name' | 'profileId'>

/**
 * C8: the quick view of one calendar entry. It reads as the post: its title, its channels
 * (mark, time, state) and the selected channel's version drawn as the platform shows it, with
 * the one next action in front and everything rarer in a menu. It dims the page without
 * blurring it (ADR-103 §2).
 */
export function PublicationCalendarPreview({
    channelsById,
    duePublicationIds,
    group,
    locale,
    onOpenChange,
    onOpenPublication,
    projectId,
    readOnly = false,
    timeZone,
}: {
    readonly channelsById: ReadonlyMap<string, ChannelIdentity>
    readonly duePublicationIds: ReadonlySet<string>
    /** The publications of the entry, first one leading; empty when closed. */
    readonly group: readonly PublicationSummary[]
    readonly locale: string
    readonly onOpenChange: (publicationId: string | null) => void
    readonly onOpenPublication: (publicationId: string) => void
    readonly projectId: string
    /** Viewer mode: the action opens a read-only page, so it is named as consultation. */
    readonly readOnly?: boolean
    readonly timeZone: string
}) {
    useLanguage()
    const leading = group[0] ?? null
    // The reader's own channel choice outlives a background refresh of the entry. Keying the
    // selection off the leading channel alone changed the editor query key whenever a refresh
    // re-sorted the entry, which dropped already-drawn content back to the loading state; the
    // pick now falls back to the lead only when it leaves the entry (QA2 Batch E follow-up).
    const [pickedId, setPickedId] = useState<string | null>(null)
    const selectedId =
        pickedId !== null && group.some(item => item.id === pickedId)
            ? pickedId
            : (leading?.id ?? null)
    const publication = group.find(item => item.id === selectedId) ?? leading
    const publicationId = publication?.id ?? null
    const editorQuery = useQuery({
        enabled: publicationId !== null,
        queryKey: projectQueryKeys.publicationEditor(projectId, publicationId ?? ''),
        queryFn: () => {
            if (publicationId === null) {
                throw new Error('A publication is required to load its preview')
            }
            return api.getPublicationEditor(projectId, publicationId)
        },
        staleTime: 30_000,
    })
    const editor = editorQuery.data?.editor
    const title =
        leading === null ? m.calendar_preview_untitled() : publicationIdentityLabel(leading)
    const channelOf = (item: PublicationSummary): ChannelIdentity =>
        channelsById.get(item.channelId) ?? {
            id: item.channelId,
            name: item.channelName,
            profileId: '',
        }

    const whenOf = (item: PublicationSummary) =>
        item.state === 'published' ? (item.publishedAt ?? item.scheduledAt) : item.scheduledAt
    const dayOf = (timestamp: number) => {
        const parts = getZonedDateTimeParts(timestamp, timeZone)
        return `${parts.year}-${parts.month}-${parts.day}`
    }
    const openedWhen = publication ? whenOf(publication) : null
    // The day was picked on the calendar: a channel on that same day reads as its time alone.
    const channelTime = (item: PublicationSummary) => {
        const when = whenOf(item)
        return when !== null && openedWhen !== null && dayOf(when) === dayOf(openedWhen)
            ? formatProjectTime(when, timeZone, locale)
            : formatSchedule(when, timeZone, locale)
    }

    return (
        <Dialog
            open={leading !== null}
            onOpenChange={open => {
                if (!open) onOpenChange(null)
            }}>
            <DialogContent
                size="form"
                padding="none"
                className="flex max-h-[min(46rem,calc(100dvh-2rem))] flex-col gap-0 overflow-hidden"
                data-calendar-preview="true"
                showCloseButton={false}>
                <header className="flex items-start gap-2 px-5 pt-4 pb-2">
                    <DialogTitle
                        className="line-clamp-2 min-w-0 flex-1 text-base font-semibold leading-snug break-words"
                        dir="auto">
                        {title}
                    </DialogTitle>
                    <div className="-mt-1 -me-2 flex shrink-0 items-center">
                        {publication !== null ? (
                            readOnly ? (
                                <ViewerMenu publication={publication} />
                            ) : (
                                <PostQuickActions
                                    editor={editor}
                                    group={group}
                                    publication={publication}
                                    due={duePublicationIds.has(publication.id)}
                                    onClose={() => onOpenChange(null)}
                                    onOpenPublication={onOpenPublication}
                                />
                            )
                        ) : null}
                        <DialogClose
                            render={
                                <IconButton
                                    label={m.common_close()}
                                    size="icon-sm"
                                    tooltip={false}
                                    variant="ghost"
                                />
                            }>
                            <CloseIcon aria-hidden="true" />
                        </DialogClose>
                    </div>
                </header>
                {publication === null ? (
                    <DialogDescription className="px-5 pb-5">
                        {m.calendar_preview_unavailable()}
                    </DialogDescription>
                ) : (
                    <>
                        <ul
                            aria-label={m.calendar_preview_channel()}
                            className="grid gap-0.5 px-3 pb-3"
                            data-calendar-preview-channels="true">
                            {group.map(item => {
                                const selected = item.id === publication.id
                                const due = duePublicationIds.has(item.id)
                                const manualTimes = manualPublicationTimestamps(item)
                                const row = (
                                    <>
                                        <ChannelAvatar channel={channelOf(item)} size="sm" />
                                        <span
                                            className="min-w-0 flex-1 truncate text-sm font-medium"
                                            dir="auto">
                                            {item.channelName}
                                        </span>
                                        <span className="flex shrink-0 flex-col items-end text-right leading-tight text-xs tabular-nums text-muted-foreground">
                                            {showsBothManualTimes(manualTimes) ? (
                                                <>
                                                    <span>
                                                        {m.publication_scheduled_for({
                                                            date: formatSchedule(
                                                                manualTimes.scheduledFor,
                                                                timeZone,
                                                                locale
                                                            ),
                                                        })}
                                                    </span>
                                                    <span>
                                                        {m.publication_marked_published_at({
                                                            date: formatSchedule(
                                                                manualTimes.markedPublishedAt,
                                                                timeZone,
                                                                locale
                                                            ),
                                                        })}
                                                    </span>
                                                </>
                                            ) : (
                                                <span>{channelTime(item)}</span>
                                            )}
                                        </span>
                                        <PublicationStatus
                                            due={due}
                                            late={isLatePost(item)}
                                            state={item.state}
                                            variant="chip"
                                        />
                                    </>
                                )
                                return (
                                    <li
                                        key={item.id}
                                        className="min-w-0"
                                        data-calendar-preview-channel={item.channelId}>
                                        {group.length > 1 ? (
                                            <button
                                                type="button"
                                                aria-pressed={selected}
                                                onClick={() => setPickedId(item.id)}
                                                className={cn(
                                                    'flex w-full min-w-0 items-center gap-2.5 rounded-md px-2 py-1.5 text-start outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring/50',
                                                    selected
                                                        ? 'bg-surface-control'
                                                        : 'hover:bg-surface-hover'
                                                )}>
                                                {row}
                                            </button>
                                        ) : (
                                            <div className="flex min-w-0 items-center gap-2.5 px-2 py-1.5">
                                                {row}
                                            </div>
                                        )}
                                    </li>
                                )
                            })}
                        </ul>
                        <div
                            className="min-h-0 flex-1 overflow-y-auto bg-surface-canvas px-5 py-4 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                            data-calendar-preview-body="true"
                            tabIndex={0}>
                            {['scheduled', 'ready'].includes(publication.state) &&
                            publication.deliveryMode === 'automatic' ? (
                                <PublicationCadenceStatus
                                    projectId={projectId}
                                    publicationId={publication.id}
                                    locale={locale}
                                    timeZone={timeZone}
                                    readOnly={readOnly}
                                />
                            ) : null}
                            <section aria-label={m.calendar_preview_content()}>
                                {/* Drawn content is never replaced by a loading state: the
                                    skeleton is only for a read that has nothing to show yet,
                                    and a refetch keeps what is already on screen. */}
                                {editor === undefined ? (
                                    editorQuery.isError ? (
                                        <p className="rounded-md bg-state-attention/10 p-3 text-sm text-muted-foreground">
                                            {m.calendar_preview_load_error()}
                                        </p>
                                    ) : (
                                        <SkeletonRegion label={m.calendar_loading()}>
                                            <Skeleton className="h-40 rounded-lg bg-surface-raised" />
                                        </SkeletonRegion>
                                    )
                                ) : (
                                    <QuickViewPreview editor={editor} />
                                )}
                            </section>
                        </div>
                        <footer className="flex items-center justify-end gap-2 px-5 py-3">
                            <PrimaryAction
                                due={duePublicationIds.has(publication.id)}
                                onOpenPublication={onOpenPublication}
                                publication={publication}
                                readOnly={readOnly}
                            />
                        </footer>
                    </>
                )}
            </DialogContent>
        </Dialog>
    )
}

/** The channel's version as the platform will show it (the post page's own preview). */
function QuickViewPreview({ editor }: { readonly editor: PublicationEditorState }) {
    const locked = !canEditPublication(editor.publication.state)
    const content = locked
        ? (editor.selectedTarget?.content ?? editor.draft.content)
        : editor.draft.content
    return <PostChannelPreview editor={editor} content={content} locked={locked} />
}

type PrimaryKind = 'publish' | 'retry' | 'review' | 'edit' | 'view'

function primaryKind(publication: PublicationSummary, due: boolean, readOnly: boolean) {
    if (!readOnly && due && canRecordManualPublication(publication)) return 'publish'
    if (!readOnly && publication.state === 'failed' && publication.deliveryMode === 'automatic')
        return 'retry'
    if (publication.state === 'ambiguous') return 'review'
    if (!readOnly && canEditPublication(publication.state)) return 'edit'
    return 'view'
}

function PrimaryAction({
    due,
    onOpenPublication,
    publication,
    readOnly,
}: {
    readonly due: boolean
    readonly onOpenPublication: (publicationId: string) => void
    readonly publication: PublicationSummary
    readonly readOnly: boolean
}) {
    const kind: PrimaryKind = primaryKind(publication, due, readOnly)
    if (kind === 'publish' || kind === 'retry') {
        return <ProjectPrimaryAction kind={kind} publication={publication} />
    }
    return (
        <DialogClose
            render={
                <Button
                    data-calendar-preview-primary={kind}
                    onClick={() => onOpenPublication(publication.id)}
                    size="sm"
                />
            }>
            {kind === 'edit' ? (
                <PenIcon aria-hidden="true" />
            ) : kind === 'review' ? (
                <ClipboardCheckIcon aria-hidden="true" />
            ) : (
                <EyeIcon aria-hidden="true" />
            )}
            {kind === 'edit'
                ? m.common_edit()
                : kind === 'review'
                  ? m.publication_review_outcome()
                  : m.common_view()}
        </DialogClose>
    )
}

/** Mark published and Retry act in place; the toast after them carries the undo. */
function ProjectPrimaryAction({
    kind,
    publication,
}: {
    readonly kind: 'publish' | 'retry'
    readonly publication: PublicationSummary
}) {
    const actions = useProjectPublicationActions()
    const reconnect = useFailedForConnection(publication)
    if (kind === 'retry' && reconnect)
        return <ReconnectChannelLink publication={publication} variant="default" />
    return (
        <Button
            data-calendar-preview-primary={kind}
            disabled={actions.pending}
            onClick={() =>
                void (kind === 'publish'
                    ? actions.onPublish(publication.id)
                    : actions.onRetryPublication(publication.id))
            }
            size="sm">
            {kind === 'publish' ? (
                <CheckIcon aria-hidden="true" />
            ) : (
                <RestartIcon aria-hidden="true" />
            )}
            {kind === 'publish'
                ? m.publication_record_published()
                : isLatePost(publication)
                  ? m.composer_publish_now_label()
                  : m.publication_retry_delivery()}
        </Button>
    )
}

function MenuTrigger() {
    return (
        <DropdownMenuTrigger
            render={
                <IconButton
                    data-calendar-preview-menu="true"
                    label={m.post_actions()}
                    size="icon-sm"
                    tooltip={false}
                    variant="ghost">
                    <MenuDotsVerticalIcon aria-hidden="true" />
                </IconButton>
            }
        />
    )
}

function useOpenPost(publication: PublicationSummary) {
    const navigate = useNavigate()
    return () =>
        void navigate({
            to: '/dashboard/projects/$projectId/posts/$postId',
            params: { projectId: publication.projectId, postId: publication.postId },
        })
}

async function copyPublicationLink(publication: PublicationSummary) {
    const url = new URL(
        `/dashboard/projects/${encodeURIComponent(publication.projectId)}/publications/${encodeURIComponent(publication.id)}`,
        window.location.origin
    ).href
    toast.add(
        (await copyToClipboard(url))
            ? { title: m.publication_link_copied(), type: 'success' }
            : { title: m.publication_link_manual_copy(), description: url, type: 'info' }
    )
}

/** A viewer may look and share, nothing else. */
function ViewerMenu({ publication }: { readonly publication: PublicationSummary }) {
    const openPost = useOpenPost(publication)
    return (
        <DropdownMenu modal={false}>
            <MenuTrigger />
            <DropdownMenuContent align="end">
                <DropdownMenuItem onClick={openPost}>
                    <DocumentTextIcon aria-hidden="true" />
                    {m.post_view()}
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => void copyPublicationLink(publication)}>
                    <LinkIcon aria-hidden="true" />
                    {m.publication_copy_link()}
                </DropdownMenuItem>
            </DropdownMenuContent>
        </DropdownMenu>
    )
}

/**
 * The rarer actions on the post and its selected channel, each through the dialog the rest of
 * Studio uses for it. Cancelling and trashing read every channel of the post first, because
 * the calendar entry may show only some of them.
 */
function PostQuickActions({
    due,
    editor,
    group,
    onClose,
    onOpenPublication,
    publication,
}: {
    readonly due: boolean
    readonly editor: PublicationEditorState | undefined
    readonly group: readonly PublicationSummary[]
    readonly onClose: () => void
    readonly onOpenPublication: (publicationId: string) => void
    readonly publication: PublicationSummary
}) {
    const { channels, project } = useProjectDashboard()
    const actions = useProjectPublicationActions()
    const navigate = useNavigate()
    const openPost = useOpenPost(publication)
    const policy = useProjectPostPolicy(project.id)
    const trash = useTrashedPosts(project.id)
    const [postChannels, setPostChannels] = useState<{
        readonly intent: 'cancel' | 'delete'
        readonly publications: readonly PublicationSummary[]
        readonly complete: boolean
        readonly error?: string
    } | null>(null)
    const canRemovePublished = policy.data?.permissions.canRemovePublishedPosts ?? false
    const queryClient = useQueryClient()
    const remoteRemoval = usePublicationRemoteRemoval({
        editor,
        enabled: canRemovePublished,
        onRefresh: () => refreshPublicationResources(queryClient, project.id),
    })
    const kind = primaryKind(publication, due, false)
    const showEdit = kind !== 'edit' && canEditPublication(publication.state)
    const identity = (item: PublicationSummary) =>
        channels.find(channel => channel.id === item.channelId) ?? {
            id: item.channelId,
            name: item.channelName,
            profileId: '',
            imageUrl: null,
        }

    async function openPostDialog(intent: 'cancel' | 'delete') {
        const visible =
            intent === 'cancel' ? group.filter(item => item.state === 'scheduled') : group
        actions.clearError()
        setPostChannels({ intent, publications: visible, complete: false })
        try {
            const all = await loadPostPublications(project.id, publication.postId)
            setPostChannels(current =>
                current?.intent === intent
                    ? {
                          intent,
                          complete: true,
                          publications:
                              intent === 'cancel'
                                  ? all.filter(item => item.state === 'scheduled')
                                  : all,
                      }
                    : current
            )
        } catch (error) {
            setPostChannels(current =>
                current?.intent === intent ? { ...current, error: formatApiError(error) } : current
            )
        }
    }

    async function duplicate() {
        const postId = await actions.onDuplicatePost(publication.postId)
        if (postId === null) return
        onClose()
        await navigate({
            to: '/dashboard/projects/$projectId/posts/$postId',
            params: { projectId: project.id, postId },
        })
    }

    return (
        <>
            <DropdownMenu modal={false}>
                <MenuTrigger />
                <DropdownMenuContent align="end">
                    <DropdownMenuItem onClick={openPost}>
                        <DocumentTextIcon aria-hidden="true" />
                        {m.post_view()}
                    </DropdownMenuItem>
                    {showEdit ? (
                        <DropdownMenuItem
                            onClick={() => {
                                onClose()
                                onOpenPublication(publication.id)
                            }}>
                            <PenIcon aria-hidden="true" />
                            {m.common_edit()}
                        </DropdownMenuItem>
                    ) : null}
                    <DropdownMenuItem onClick={() => void copyPublicationLink(publication)}>
                        <LinkIcon aria-hidden="true" />
                        {m.publication_copy_link()}
                    </DropdownMenuItem>
                    <DropdownMenuItem disabled={actions.pending} onClick={() => void duplicate()}>
                        <CopyIcon aria-hidden="true" />
                        {m.post_duplicate_as_draft()}
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                    {group.some(item => item.state === 'scheduled') ? (
                        <DropdownMenuItem
                            data-calendar-preview-cancel-all="true"
                            onClick={() => void openPostDialog('cancel')}>
                            <ForbiddenIcon aria-hidden="true" />
                            {m.post_cancel_all()}
                        </DropdownMenuItem>
                    ) : null}
                    <RemoteRemovalMenuItem removal={remoteRemoval} publicationId={publication.id} />
                    <DropdownMenuItem
                        data-calendar-preview-trash="true"
                        onClick={() => void openPostDialog('delete')}
                        variant="destructive">
                        <TrashBinMinimalisticIcon aria-hidden="true" />
                        {m.post_move_to_trash()}
                    </DropdownMenuItem>
                </DropdownMenuContent>
            </DropdownMenu>
            <PostCancellationDialog
                open={postChannels?.intent === 'cancel'}
                onOpenChange={open => {
                    if (!open) setPostChannels(null)
                }}
                pending={actions.pending || (postChannels !== null && !postChannels.complete)}
                error={postChannels ? (postChannels.error ?? actions.error) : null}
                channels={(postChannels?.intent === 'cancel' ? postChannels.publications : []).map(
                    item => ({ publicationId: item.id, channel: identity(item) })
                )}
                onConfirm={async () => {
                    if (postChannels === null || !postChannels.complete) return false
                    return actions.onCancelPost(
                        publication.postId,
                        postChannels.publications.map(item => item.id)
                    )
                }}
            />
            <PostDeletionDialog
                open={postChannels?.intent === 'delete'}
                onOpenChange={open => {
                    if (!open) setPostChannels(null)
                }}
                pending={actions.pending}
                complete={postChannels?.complete ?? false}
                error={postChannels ? (postChannels.error ?? actions.error) : null}
                canRemovePublished={canRemovePublished}
                retentionDays={trash.data?.retentionDays}
                channels={(postChannels?.intent === 'delete' ? postChannels.publications : []).map(
                    item => ({ publication: item, channel: identity(item) })
                )}
                onConfirm={async (publishedIds, scheduledIds) => {
                    if (postChannels === null || !postChannels.complete) return false
                    const deleted = await actions.onDeletePost(
                        publication.postId,
                        publishedIds,
                        scheduledIds
                    )
                    if (deleted) onClose()
                    return deleted
                }}
            />
            {remoteRemoval.dialog}
        </>
    )
}
