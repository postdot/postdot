import { Button } from '@postdot/ui/components/button'
import {
    Dialog,
    DialogClose,
    DialogContent,
    DialogFooter,
    DialogHeader,
    DialogTitle,
    DialogDescription,
} from '@postdot/ui/components/dialog'
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuSeparator,
    DropdownMenuTrigger,
} from '@postdot/ui/components/dropdown-menu'
import { IconButton } from '@postdot/ui/components/icon-button'
import { Input } from '@postdot/ui/components/input'
import { toast } from '@postdot/ui/components/toast'
import {
    Tooltip,
    TooltipContent,
    TooltipProvider,
    TooltipTrigger,
} from '@postdot/ui/components/tooltip'
import { cn } from '@postdot/ui/lib/utils'
import { CheckIcon } from '@solar-icons/react/linear/check'
import { ClipboardCheckIcon } from '@solar-icons/react/linear/clipboard-check'
import { CopyIcon } from '@solar-icons/react/linear/copy'
import { EyeIcon } from '@solar-icons/react/linear/eye'
import { GalleryIcon } from '@solar-icons/react/linear/gallery'
import { LinkIcon } from '@solar-icons/react/linear/link'
import { MenuDotsVerticalIcon } from '@solar-icons/react/linear/menu-dots-vertical'
import { PenIcon } from '@solar-icons/react/linear/pen'
import { RestartIcon } from '@solar-icons/react/linear/restart'
import { TrashBinMinimalisticIcon } from '@solar-icons/react/linear/trash-bin-minimalistic'
import { Link } from '@tanstack/react-router'
import { useEffect, useRef, useState, type ReactNode } from 'react'

import { StatusText, type StatusTone } from '@/components/status-text'
import { api, type Channel, type PublicationSummary } from '@/lib/api'
import { useOptionalProjectDashboard } from '@/lib/dashboard-context'
import { formatProjectDateTime } from '@/lib/date-time'
import { useLanguage } from '@/lib/i18n'
import { publicationIdentityLabel } from '@/lib/publication-identity'
import { canEditPublication } from '@/lib/publication-lifecycle'
import { canRecordManualPublication } from '@/lib/publication-lifecycle'
import { groupQueuePublicationsByPost } from '@/lib/publication-queue'
import * as m from '@/paraglide/messages.js'
import { getLocale } from '@/paraglide/runtime.js'
import { providerRegistry } from '@/providers/registry'

import { EmptyState, type EmptyStateIllustration, type EmptyStateLayout } from './empty-state'
import { ChannelAvatar } from './identity-visuals'

export type PublicationState = PublicationSummary['state']

export function PublicationList({
    emptyDescription,
    emptyAction,
    emptyIllustration,
    emptyLayout,
    emptyTitle,
    allSelected = false,
    publications,
    duePublicationIds,
    onDeleteDraft,
    onDuplicateDraft,
    onCancelPost,
    onDeletePost,
    onPublish,
    onRetry,
    onUndoPublish,
    onToggleAll,
    pending = false,
    onToggleSelection,
    readOnly = false,
    selectedPublicationIds,
    showCreationDate = false,
    showPostLink = false,
    showIdentity = true,
    groupByPost = false,
    timeZone,
}: {
    /** False when every row belongs to the same post, as on the post page (audit P10). */
    readonly showIdentity?: boolean
    readonly emptyDescription?: string | null
    readonly emptyAction?: ReactNode
    readonly emptyIllustration?: EmptyStateIllustration
    readonly emptyLayout?: EmptyStateLayout
    readonly emptyTitle?: string
    readonly allSelected?: boolean
    readonly publications: readonly PublicationSummary[]
    readonly duePublicationIds?: ReadonlySet<string>
    readonly onPublish?: (publicationId: string) => Promise<boolean>
    readonly onUndoPublish?: (publicationId: string) => Promise<boolean>
    readonly onRetry?: (publicationId: string) => Promise<boolean>
    readonly onDeleteDraft?: (publication: PublicationSummary) => void
    readonly onDuplicateDraft?: (publicationId: string) => void
    /** Offered on a post group with scheduled channels: cancels all of them in one step. */
    readonly onCancelPost?: (
        postId: string,
        scheduledPublications: readonly PublicationSummary[]
    ) => void
    /** Offered on every post group: moves the whole post to the trash (ADR-107). */
    readonly onDeletePost?: (
        postId: string,
        visiblePublications: readonly PublicationSummary[]
    ) => void
    readonly onToggleAll?: () => void
    readonly pending?: boolean
    readonly onToggleSelection?: (publication: PublicationSummary) => void
    readonly readOnly?: boolean
    readonly selectedPublicationIds?: ReadonlySet<string>
    readonly showCreationDate?: boolean
    readonly showPostLink?: boolean
    readonly groupByPost?: boolean
    readonly timeZone: string
}) {
    useLanguage()
    if (publications.length === 0) {
        return (
            <EmptyState
                action={emptyAction}
                description={
                    emptyDescription === undefined
                        ? m.publication_empty_description()
                        : emptyDescription
                }
                illustration={emptyIllustration}
                layout={emptyLayout}
                title={emptyTitle ?? m.publication_empty_title()}
                className="mt-4"
                data-publication-empty-state="true"
            />
        )
    }

    const selectionEnabled = onToggleSelection !== undefined && selectedPublicationIds !== undefined
    const selectedVisibleCount = selectionEnabled
        ? publications.reduce(
              (count, publication) => count + (selectedPublicationIds.has(publication.id) ? 1 : 0),
              0
          )
        : 0
    const resolvedAllSelected =
        allSelected || (publications.length > 0 && selectedVisibleCount === publications.length)

    return (
        <TooltipProvider delay={450}>
            <div
                className={cn(
                    'mt-4 overflow-hidden rounded-lg border border-border bg-surface-raised p-1 page-lg:grid page-lg:gap-x-2',
                    selectionEnabled
                        ? 'page-lg:grid-cols-[auto_minmax(11rem,0.85fr)_minmax(0,1fr)_max-content]'
                        : 'page-lg:grid-cols-[minmax(11rem,0.85fr)_minmax(0,1fr)_max-content]'
                )}
                data-publication-list="true">
                {selectionEnabled ? (
                    <PublicationTableHeader
                        groupByPost={groupByPost}
                        allSelected={resolvedAllSelected}
                        disabled={pending || onToggleAll === undefined}
                        indeterminate={selectedVisibleCount > 0 && !resolvedAllSelected}
                        onToggleAll={onToggleAll}
                    />
                ) : null}
                <div className="space-y-1 page-lg:col-span-full page-lg:grid page-lg:grid-cols-subgrid page-lg:gap-y-1 page-lg:space-y-0">
                    {(groupByPost
                        ? groupQueuePublicationsByPost(publications)
                        : [{ postId: 'queue', publications }]
                    ).map(group => (
                        <div
                            key={group.postId}
                            data-queue-post-group={groupByPost ? group.postId : undefined}
                            className="space-y-1 border-t border-border/70 pb-1 first:border-t-0 page-lg:col-span-full page-lg:grid page-lg:grid-cols-subgrid page-lg:gap-y-1 page-lg:space-y-0">
                            {groupByPost ? (
                                <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 px-3 pb-1.5 pt-4 page-lg:col-span-full">
                                    <h2 className="min-w-0 basis-full text-sm font-semibold page-sm:flex-1 page-sm:basis-auto">
                                        {publicationIdentityLabel(group.publications[0]!)}
                                    </h2>
                                    {onCancelPost &&
                                    !readOnly &&
                                    group.publications.some(
                                        publication => publication.state === 'scheduled'
                                    ) ? (
                                        <button
                                            type="button"
                                            data-queue-cancel-post={group.postId}
                                            disabled={pending}
                                            className="text-xs text-muted-foreground hover:text-foreground hover:underline disabled:opacity-50"
                                            onClick={() =>
                                                onCancelPost(
                                                    group.postId,
                                                    group.publications.filter(
                                                        publication =>
                                                            publication.state === 'scheduled'
                                                    )
                                                )
                                            }>
                                            {m.post_cancel_all()}
                                        </button>
                                    ) : null}
                                    {onDeletePost && !readOnly ? (
                                        <button
                                            type="button"
                                            data-queue-delete-post={group.postId}
                                            disabled={pending}
                                            className="text-xs text-muted-foreground hover:text-state-failed hover:underline disabled:opacity-50"
                                            onClick={() =>
                                                onDeletePost(group.postId, group.publications)
                                            }>
                                            {m.post_delete()}
                                        </button>
                                    ) : null}
                                    <Link
                                        className="text-xs text-muted-foreground hover:text-foreground hover:underline"
                                        to="/dashboard/projects/$projectId/posts/$postId"
                                        params={{
                                            projectId: group.publications[0]!.projectId,
                                            postId: group.postId,
                                        }}>
                                        {m.post_view()}
                                    </Link>
                                </div>
                            ) : null}
                            {group.publications.map(publication => {
                                const selected =
                                    selectedPublicationIds?.has(publication.id) ?? false
                                return (
                                    <PublicationListItem
                                        key={publication.id}
                                        due={duePublicationIds?.has(publication.id) ?? false}
                                        onDeleteDraft={onDeleteDraft}
                                        onDuplicateDraft={onDuplicateDraft}
                                        onPublish={onPublish}
                                        onRetry={onRetry}
                                        onUndoPublish={onUndoPublish}
                                        onToggleSelection={
                                            selectionEnabled
                                                ? () => onToggleSelection(publication)
                                                : undefined
                                        }
                                        pending={pending}
                                        publication={publication}
                                        readOnly={readOnly}
                                        selected={selected}
                                        showCreationDate={showCreationDate}
                                        showPostLink={showPostLink && !groupByPost}
                                        showIdentity={showIdentity && !groupByPost}
                                        timeZone={timeZone}
                                    />
                                )
                            })}
                        </div>
                    ))}
                </div>
            </div>
        </TooltipProvider>
    )
}

function PublicationTableHeader({
    groupByPost,
    allSelected,
    disabled,
    indeterminate,
    onToggleAll,
}: {
    readonly groupByPost: boolean
    readonly allSelected: boolean
    readonly disabled: boolean
    readonly indeterminate: boolean
    readonly onToggleAll?: () => void
}) {
    return (
        <div
            className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] items-center gap-x-2 border-b border-border px-2 py-2 page-sm:px-3 page-lg:col-span-full page-lg:grid-cols-subgrid"
            data-publication-table-header="true">
            <SelectionCheckbox
                checked={allSelected}
                dataQueueSelectAll
                disabled={disabled}
                indeterminate={indeterminate}
                label={allSelected ? m.queue_clear_selection() : m.queue_select_all_visible()}
                onChange={() => onToggleAll?.()}
            />
            <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 page-lg:col-span-3 page-lg:grid-cols-subgrid page-lg:gap-7">
                <div className="min-w-0">
                    <span className="block truncate text-xs font-medium text-muted-foreground">
                        {groupByPost ? m.queue_column_destination() : m.queue_column_publication()}
                    </span>
                    <span className="mt-1 block truncate text-xs font-medium text-muted-foreground page-lg:hidden">
                        {groupByPost ? null : m.queue_column_destination()}
                    </span>
                </div>
                <span className="hidden truncate text-xs font-medium text-muted-foreground page-lg:block">
                    {groupByPost ? null : m.queue_column_destination()}
                </span>
                <span className="text-right text-xs font-medium text-muted-foreground">
                    {m.queue_column_action()}
                </span>
            </div>
        </div>
    )
}

function PublicationListItem({
    due,
    onDeleteDraft,
    onDuplicateDraft,
    onPublish,
    onRetry,
    onUndoPublish,
    onToggleSelection,
    pending,
    publication,
    readOnly,
    selected,
    showCreationDate = false,
    showPostLink,
    showIdentity,
    timeZone,
}: {
    readonly due: boolean
    readonly onDeleteDraft?: (publication: PublicationSummary) => void
    readonly onDuplicateDraft?: (publicationId: string) => void
    readonly onPublish?: (publicationId: string) => Promise<boolean>
    readonly onUndoPublish?: (publicationId: string) => Promise<boolean>
    readonly onRetry?: (publicationId: string) => Promise<boolean>
    readonly onToggleSelection?: () => void
    readonly pending: boolean
    readonly publication: PublicationSummary
    readonly readOnly: boolean
    readonly selected: boolean
    readonly showCreationDate: boolean
    readonly showIdentity: boolean
    readonly showPostLink: boolean
    readonly timeZone: string
}) {
    const selectionEnabled = onToggleSelection !== undefined
    const showManualAction = canRecordManualPublication(publication) && onPublish !== undefined
    const showRetryAction =
        publication.state === 'failed' &&
        publication.deliveryMode === 'automatic' &&
        onRetry !== undefined
    const showReviewAction = publication.state === 'ambiguous'
    // Q4: a mistaken manual record can be withdrawn from the history list.
    const showUndoPublishAction =
        publication.state === 'published' &&
        publication.deliveryMode === 'manual' &&
        !readOnly &&
        onUndoPublish !== undefined
    const editable = !readOnly && canEditPublication(publication.state)

    return (
        <div
            data-publication-selection-card="true"
            data-publication-selection-active={selected || undefined}
            className={cn(
                'min-w-0 rounded-md transition-[background-color,box-shadow] hover:bg-surface-hover page-lg:col-span-full page-lg:grid page-lg:grid-cols-subgrid page-lg:items-center page-lg:gap-x-2 page-lg:px-2 page-lg:py-1.5 page-sm:page-lg:px-3',
                selected && 'bg-primary/[0.07]'
            )}>
            <div
                className={cn(
                    'grid min-w-0 items-start gap-x-2 page-lg:contents',
                    selectionEnabled ? 'grid-cols-[auto_minmax(0,1fr)]' : 'grid-cols-1'
                )}>
                {selectionEnabled ? (
                    <SelectionCheckbox
                        checked={selected}
                        dataPublicationSelectionToggle
                        label={
                            selected
                                ? m.queue_deselect_publication({
                                      title: publicationIdentityLabel(publication),
                                  })
                                : m.queue_select_publication({
                                      title: publicationIdentityLabel(publication),
                                  })
                        }
                        className="mt-4 ml-2 page-lg:col-start-1 page-lg:row-start-1 page-lg:m-0"
                        onChange={() => onToggleSelection?.()}
                    />
                ) : null}
                <PublicationRow
                    sharedColumns
                    selectionEnabled={selectionEnabled}
                    action={
                        <div className="flex flex-wrap items-center justify-end gap-1">
                            {showPostLink ? (
                                <Link
                                    className="px-2 py-1 text-xs text-muted-foreground hover:text-foreground hover:underline"
                                    to="/dashboard/projects/$projectId/posts/$postId"
                                    params={{
                                        projectId: publication.projectId,
                                        postId: publication.postId,
                                    }}>
                                    {m.post_view()}
                                </Link>
                            ) : null}
                            {showRetryAction ? (
                                <Button
                                    data-publication-action="retry"
                                    disabled={pending}
                                    onClick={() => void onRetry(publication.id)}
                                    size="sm"
                                    type="button">
                                    <RestartIcon aria-hidden="true" />
                                    {m.publication_retry_delivery()}
                                </Button>
                            ) : showManualAction ? (
                                <Button
                                    data-publication-action="record-published"
                                    disabled={pending}
                                    onClick={() => void onPublish(publication.id)}
                                    size="sm"
                                    type="button">
                                    <CheckIcon aria-hidden="true" />
                                    {m.publication_record_published()}
                                </Button>
                            ) : showUndoPublishAction ? (
                                <Button
                                    className="text-muted-foreground hover:text-foreground"
                                    data-publication-action="undo-publish"
                                    disabled={pending}
                                    onClick={() => void onUndoPublish(publication.id)}
                                    size="sm"
                                    type="button"
                                    variant="ghost">
                                    <RestartIcon aria-hidden="true" />
                                    {m.publication_undo_publish()}
                                </Button>
                            ) : showReviewAction ? (
                                <Button
                                    aria-label={m.publication_review_outcome()}
                                    className="text-muted-foreground hover:text-foreground"
                                    data-publication-action="review-outcome"
                                    nativeButton={false}
                                    render={
                                        <Link
                                            params={{
                                                projectId: publication.projectId,
                                                publicationId: publication.id,
                                            }}
                                            to="/dashboard/projects/$projectId/publications/$publicationId"
                                        />
                                    }
                                    size="sm"
                                    variant="ghost">
                                    <ClipboardCheckIcon aria-hidden="true" className="size-4" />
                                    <span>{m.publication_review_outcome()}</span>
                                </Button>
                            ) : (
                                <div className="flex items-center gap-1">
                                    <Button
                                        aria-label={
                                            publication.state === 'draft'
                                                ? m.queue_resume_draft()
                                                : editable
                                                  ? m.common_edit()
                                                  : m.common_view()
                                        }
                                        className="text-muted-foreground hover:text-foreground"
                                        nativeButton={false}
                                        render={
                                            <Link
                                                params={{
                                                    projectId: publication.projectId,
                                                    publicationId: publication.id,
                                                }}
                                                to="/dashboard/projects/$projectId/publications/$publicationId"
                                            />
                                        }
                                        size="sm"
                                        variant="ghost">
                                        {editable ? (
                                            <PenIcon aria-hidden="true" className="size-4" />
                                        ) : (
                                            <EyeIcon aria-hidden="true" className="size-4" />
                                        )}
                                        <span>
                                            {publication.state === 'draft'
                                                ? m.queue_resume_draft()
                                                : editable
                                                  ? m.common_edit()
                                                  : m.common_view()}
                                        </span>
                                    </Button>
                                </div>
                            )}
                            <PublicationRowMenu
                                publication={publication}
                                pending={pending}
                                onDeleteDraft={onDeleteDraft}
                                onDuplicateDraft={onDuplicateDraft}
                            />
                        </div>
                    }
                    due={due}
                    publication={publication}
                    showIdentity={showIdentity}
                    showCreationDate={showCreationDate}
                    timeZone={timeZone}
                />
            </div>
        </div>
    )
}

export function PublicationRowMenu({
    dangerItems,
    items,
    publication,
    pending,
    onDeleteDraft,
    onDuplicateDraft,
}: {
    /** Further actions of the surface, after the link. */
    readonly items?: ReactNode
    /** Actions that stop or undo something, after a separator. */
    readonly dangerItems?: ReactNode
    readonly publication: PublicationSummary
    readonly pending: boolean
    readonly onDeleteDraft?: (publication: PublicationSummary) => void
    readonly onDuplicateDraft?: (publicationId: string) => void
}) {
    const [fallbackUrl, setFallbackUrl] = useState<string | null>(null)
    const input = useRef<HTMLInputElement>(null)
    const isDraft = publication.state === 'draft'
    async function copyLink() {
        const url = new URL(
            `/dashboard/projects/${encodeURIComponent(publication.projectId)}/publications/${encodeURIComponent(publication.id)}`,
            window.location.origin
        ).href
        try {
            if (!navigator.clipboard?.writeText) {
                setFallbackUrl(url)
                return
            }
            await navigator.clipboard.writeText(url)
            toast.add({ title: m.publication_link_copied(), type: 'success' })
        } catch {
            setFallbackUrl(url)
        }
    }
    return (
        <>
            <DropdownMenu modal={false}>
                <DropdownMenuTrigger
                    render={
                        <IconButton
                            label={isDraft ? m.queue_draft_actions() : m.queue_bulk_actions()}
                            data-publication-draft-actions={isDraft ? 'true' : undefined}
                            data-publication-row-actions="true"
                            disabled={pending}
                            size="icon-sm"
                            type="button"
                            variant="ghost">
                            <MenuDotsVerticalIcon aria-hidden="true" />
                        </IconButton>
                    }
                />
                <DropdownMenuContent align="end" className="min-w-40">
                    <DropdownMenuItem onClick={() => void copyLink()}>
                        <LinkIcon aria-hidden="true" />
                        {m.publication_copy_link()}
                    </DropdownMenuItem>
                    {items}
                    {isDraft && onDuplicateDraft ? (
                        <DropdownMenuItem
                            disabled={pending}
                            onClick={() => onDuplicateDraft(publication.id)}>
                            <CopyIcon aria-hidden="true" />
                            {m.queue_duplicate_draft()}
                        </DropdownMenuItem>
                    ) : null}
                    {dangerItems || (isDraft && onDeleteDraft) ? <DropdownMenuSeparator /> : null}
                    {dangerItems}
                    {isDraft && onDeleteDraft ? (
                        <>
                            <DropdownMenuItem
                                disabled={pending}
                                onClick={() => onDeleteDraft(publication)}
                                variant="destructive">
                                <TrashBinMinimalisticIcon aria-hidden="true" />
                                {m.queue_delete_draft()}
                            </DropdownMenuItem>
                        </>
                    ) : null}
                </DropdownMenuContent>
            </DropdownMenu>
            <Dialog
                open={fallbackUrl !== null}
                onOpenChange={open => {
                    if (!open) setFallbackUrl(null)
                }}>
                <DialogContent initialFocus={input}>
                    <DialogHeader>
                        <DialogTitle>{m.publication_copy_link()}</DialogTitle>
                        <DialogDescription>{m.publication_link_manual_copy()}</DialogDescription>
                    </DialogHeader>
                    <Input
                        aria-label={m.publication_link_label()}
                        onFocus={event => event.currentTarget.select()}
                        readOnly
                        ref={input}
                        value={fallbackUrl ?? ''}
                    />
                    <DialogFooter>
                        <DialogClose render={<Button type="button" variant="outline" />}>
                            {m.common_close()}
                        </DialogClose>
                    </DialogFooter>
                </DialogContent>
            </Dialog>
        </>
    )
}

function SelectionCheckbox({
    checked,
    className,
    dataPublicationSelectionToggle = false,
    dataQueueSelectAll = false,
    disabled = false,
    indeterminate = false,
    label,
    onChange,
}: {
    readonly checked: boolean
    readonly className?: string
    readonly dataPublicationSelectionToggle?: boolean
    readonly dataQueueSelectAll?: boolean
    readonly disabled?: boolean
    readonly indeterminate?: boolean
    readonly label: string
    readonly onChange: (checked: boolean) => void
}) {
    const inputRef = useRef<HTMLInputElement>(null)

    useEffect(() => {
        if (inputRef.current !== null) inputRef.current.indeterminate = indeterminate
    }, [indeterminate])

    return (
        <label
            className={cn(
                'flex size-6 shrink-0 cursor-pointer items-center justify-center',
                className
            )}
            data-publication-selection-toggle={dataPublicationSelectionToggle ? 'true' : undefined}
            data-queue-select-all={dataQueueSelectAll ? 'true' : undefined}>
            <input
                ref={inputRef}
                aria-label={label}
                checked={checked}
                className="peer sr-only"
                disabled={disabled}
                onChange={event => onChange(event.currentTarget.checked)}
                type="checkbox"
            />
            <span
                aria-hidden="true"
                className={cn(
                    'flex size-5 items-center justify-center rounded-[5px] border border-muted-foreground/45 bg-transparent text-transparent transition-[background-color,border-color,box-shadow]',
                    'peer-focus-visible:ring-2 peer-focus-visible:ring-primary peer-focus-visible:ring-offset-2 peer-focus-visible:ring-offset-background',
                    'peer-disabled:cursor-not-allowed peer-disabled:opacity-50',
                    (checked || indeterminate) &&
                        'border-primary bg-primary text-primary-foreground shadow-control'
                )}>
                {checked ? (
                    <CheckIcon className="size-3.5" />
                ) : indeterminate ? (
                    <span className="h-0.5 w-2.5 rounded-full bg-current" />
                ) : null}
            </span>
        </label>
    )
}

export function PublicationRow({
    action,
    channelIdentity,
    due = false,
    publication,
    sharedColumns = false,
    selectionEnabled = false,
    showCreationDate = false,
    showIdentity = true,
    timeZone,
}: {
    readonly sharedColumns?: boolean
    readonly selectionEnabled?: boolean
    readonly action?: ReactNode
    readonly channelIdentity?: Pick<Channel, 'id' | 'name' | 'profileId'>
    readonly due?: boolean
    readonly publication: PublicationSummary
    readonly showIdentity?: boolean
    readonly showCreationDate?: boolean
    readonly timeZone: string
}) {
    const { locale } = useLanguage()
    // ADR-103 §3: every listed publication shows its channel's mark.
    const dashboard = useOptionalProjectDashboard()
    const channel = channelIdentity ??
        dashboard?.channels.find(item => item.id === publication.channelId) ?? {
            id: publication.channelId,
            name: publication.channelName,
            profileId: '',
        }
    const identityLabel = publicationIdentityLabel(publication)
    const createdAt = normalizePublicationTimestamp(publication.createdAt)
    const lastEditedAt =
        normalizePublicationTimestamp(publication.lastEditedAt) ??
        normalizePublicationTimestamp(publication.updatedAt) ??
        createdAt
    return (
        <div
            className={cn(
                // Q2/Q6: one dense line on desktop, two at most on a phone with actions beside.
                'grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 px-2 py-2 page-sm:px-3',
                sharedColumns && 'page-lg:contents',
                action && !sharedColumns
                    ? 'page-lg:grid-cols-[minmax(11rem,0.85fr)_minmax(0,1fr)_auto] page-lg:items-center page-lg:gap-7'
                    : ''
            )}>
            <Link
                to="/dashboard/projects/$projectId/publications/$publicationId"
                params={{
                    projectId: publication.projectId,
                    publicationId: publication.id,
                }}
                data-publication-edit-link="true"
                className={cn(
                    'col-start-1 row-start-1 group min-w-0',
                    sharedColumns &&
                        (selectionEnabled ? 'page-lg:col-start-2' : 'page-lg:col-start-1'),
                    sharedColumns
                        ? 'page-lg:col-span-2 page-lg:grid page-lg:grid-cols-subgrid page-lg:items-center page-lg:gap-7'
                        : action
                          ? 'page-lg:col-span-2 page-lg:grid page-lg:grid-cols-[minmax(11rem,0.85fr)_minmax(0,1fr)] page-lg:items-center page-lg:gap-7'
                          : ''
                )}>
                {showIdentity ? (
                    <div className="flex min-w-0 items-start gap-2">
                        {publication.mediaCount > 0 ? (
                            <PublicationMediaThumbnail publication={publication} />
                        ) : null}
                        <div className="min-w-0">
                            <Tooltip>
                                <TooltipTrigger
                                    render={
                                        <h2 className="truncate text-sm font-medium">
                                            {identityLabel}
                                        </h2>
                                    }
                                />
                                <TooltipContent>{identityLabel}</TooltipContent>
                            </Tooltip>
                        </div>
                    </div>
                ) : (
                    // The group or page already shows the post; assistive tech still needs it.
                    <span className="sr-only">{identityLabel}, </span>
                )}
                <div className={cn('min-w-0', !showIdentity && 'page-lg:col-span-2')}>
                    <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                        <span className="inline-flex min-w-0 max-w-full items-center gap-2">
                            <ChannelAvatar channel={channel} size="xs" className="size-5" />
                            <Tooltip>
                                <TooltipTrigger
                                    render={
                                        <span className="min-w-0 truncate text-sm font-medium">
                                            {publication.channelName}
                                        </span>
                                    }
                                />
                                <TooltipContent>{publication.channelName}</TooltipContent>
                            </Tooltip>
                        </span>
                        {due ? (
                            <PublicationDueIndicator />
                        ) : (
                            <PublicationStatus state={publication.state} />
                        )}
                        {/* D9: published work shows when it went out, not when it was planned. */}
                        {!showCreationDate &&
                        (publication.publishedAt ?? publication.scheduledAt) !== null ? (
                            <span className="text-xs tabular-nums text-muted-foreground">
                                {formatSchedule(
                                    publication.state === 'published'
                                        ? (publication.publishedAt ?? publication.scheduledAt)
                                        : publication.scheduledAt,
                                    timeZone,
                                    locale
                                )}
                            </span>
                        ) : null}
                        {publication.draftReviewState === 'review_required' ? (
                            <span
                                data-publication-review-required="true"
                                className="text-xs font-medium text-state-attention">
                                {m.editor_target_review_required()}
                            </span>
                        ) : null}
                    </div>
                    {showCreationDate ? (
                        <p
                            className={cn(
                                'mt-1 text-xs leading-5 text-muted-foreground',
                                !showCreationDate && 'truncate'
                            )}>
                            {showCreationDate
                                ? m.publication_draft_dates({
                                      created: formatPublicationDateTime(
                                          createdAt,
                                          timeZone,
                                          locale
                                      ),
                                      edited: formatPublicationDateTime(
                                          lastEditedAt,
                                          timeZone,
                                          locale
                                      ),
                                  })
                                : formatSchedule(publication.scheduledAt, timeZone, locale)}
                        </p>
                    ) : null}
                </div>
            </Link>
            {action ? (
                <div
                    className={cn(
                        'col-start-2 row-start-1 flex min-w-0 items-center justify-end page-lg:col-start-3 page-lg:row-start-1 page-lg:w-auto',
                        sharedColumns && selectionEnabled && 'page-lg:col-start-4'
                    )}>
                    {action}
                </div>
            ) : null}
        </div>
    )
}

function normalizePublicationTimestamp(value: unknown): number | null {
    const timestamp = typeof value === 'number' ? value : Number(value)
    return Number.isFinite(timestamp) ? timestamp : null
}

function formatPublicationDateTime(timestamp: number | null, timeZone: string, locale: string) {
    return timestamp === null ? '-' : formatProjectDateTime(timestamp, timeZone, locale)
}

function PublicationMediaThumbnail({ publication }: { readonly publication: PublicationSummary }) {
    const assetId = publication.mediaAssetIds?.[0]
    return (
        <span
            aria-hidden="true"
            className="relative flex size-9 shrink-0 items-center justify-center overflow-hidden rounded-md bg-surface-control text-muted-foreground">
            <GalleryIcon className="size-4" />
            {assetId ? (
                <img
                    alt=""
                    className="absolute size-9 rounded-md object-cover"
                    loading="lazy"
                    onError={event => {
                        event.currentTarget.style.display = 'none'
                    }}
                    src={api.mediaContentUrl(publication.projectId, assetId, 'thumbnail')}
                />
            ) : null}
        </span>
    )
}

function PublicationDueIndicator() {
    return (
        <Tooltip>
            <TooltipTrigger
                render={
                    <span
                        aria-label={m.publication_due_manual()}
                        className="inline-flex size-5 shrink-0 cursor-help items-center justify-center text-state-attention outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
                        role="img"
                        tabIndex={0}>
                        <ClipboardCheckIcon aria-hidden="true" className="size-4" />
                    </span>
                }
            />
            <TooltipContent>{m.publication_due_manual()}</TooltipContent>
        </Tooltip>
    )
}

export function PublicationStatus({
    due = false,
    state,
    variant,
}: {
    readonly due?: boolean
    readonly state: PublicationState
    readonly variant?: 'text' | 'chip'
}) {
    useLanguage()
    return due ? (
        <StatusText tone="attention" variant={variant}>
            {m.publication_due_manual()}
        </StatusText>
    ) : (
        <StatusText tone={publicationStatusTone(state)} variant={variant}>
            {publicationStateLabel(state)}
        </StatusText>
    )
}

export function publicationStatusTone(state: PublicationState): StatusTone {
    if (state === 'failed' || state === 'ambiguous') return 'critical'
    if (state === 'published') return 'positive'
    if (state === 'scheduled' || state === 'ready' || state === 'publishing') return 'progress'
    return 'neutral'
}

export function channelMarkerClass(profileId: string) {
    const marker = providerRegistry.get(profileId)?.markerClassName
    if (marker) return marker
    if (profileId === 'manual-message') return 'text-state-queued'
    return 'text-primary'
}

export function channelProfileLabel(profileId: string) {
    const provider = providerRegistry.get(profileId)
    if (provider) return provider.profileLabel()
    if (profileId === 'manual-message') return m.channel_manual_profile()
    if (profileId === 'custom') return m.channel_custom_profile()
    return m.channel_profile()
}

export function formatSchedule(
    timestamp: number | null,
    timeZone = 'UTC',
    locale: string = getLocale()
) {
    return formatProjectDateTime(timestamp, timeZone, locale, m.publication_unscheduled())
}

export function publicationStateLabel(state: PublicationState) {
    if (state === 'scheduled') return m.publication_state_queued()
    if (state === 'ready') return m.publication_state_ready()
    if (state === 'publishing') return m.publication_state_publishing()
    if (state === 'published') return m.publication_state_published()
    if (state === 'failed') return m.publication_state_failed()
    if (state === 'ambiguous') return m.publication_state_needs_review()
    if (state === 'cancelled') return m.publication_state_cancelled()
    return m.publication_state_draft()
}
