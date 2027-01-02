import { Button } from '@postdot/ui/components/button'
import { Tabs, TabsList, TabsTrigger } from '@postdot/ui/components/tabs'
import { toast } from '@postdot/ui/components/toast'
import { AddIcon } from '@solar-icons/react/linear/add'
import { CalendarAddIcon } from '@solar-icons/react/linear/calendar-add'
import { PenIcon } from '@solar-icons/react/linear/pen'
import { RefreshIcon } from '@solar-icons/react/linear/refresh'
import { TrashBinMinimalisticIcon } from '@solar-icons/react/linear/trash-bin-minimalistic'
import { UploadIcon } from '@solar-icons/react/linear/upload'
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { useNavigate } from '@tanstack/react-router'
import { lazy, startTransition, Suspense, useCallback, useEffect, useMemo, useState } from 'react'

import { BulkActionBar } from '@/components/bulk-action-bar'
import { EmptyState, type EmptyStateIllustration } from '@/components/empty-state'
import { ActiveFilters, type FilterGroup, FilterMenu, SortMenu } from '@/components/filter-controls'
import { PageFrame } from '@/components/page-frame'
import { PlanningViews } from '@/components/planning-views'
import { PostCsvImportDialog } from '@/components/post-csv-import-dialog'
import { PostTrashList } from '@/components/post-trash-list'
import { PublicationBulkEditDialog } from '@/components/publication-bulk-edit-dialog'
import { PublicationDraftDeletionDialog } from '@/components/publication-draft-deletion-dialog'
import { PublicationListSkeleton } from '@/components/publication-list-skeleton'
import { QueryErrorState } from '@/components/query-error-state'
import { QueueAgenda, type QueueAgendaActions } from '@/components/queue-agenda'
import { api, formatApiError, type PublicationSummary } from '@/lib/api'
import { useDashboardGlobal, useProjectDashboard } from '@/lib/dashboard-context'
import { formatNumber } from '@/lib/format'
import { useLanguage } from '@/lib/i18n'
import { formatMessageNumber } from '@/lib/message-number'
import { loadPostPublications } from '@/lib/post-publications'
import {
    useProjectPostPolicy,
    useProjectPublicationActions,
    useTrashedPosts,
} from '@/lib/project-publication-actions'
import { projectQueryKeys } from '@/lib/project-realtime'
import { useProjectPublicationData, useProjectPublicationPagination } from '@/lib/project-resources'
import { useProjectTagCatalog } from '@/lib/project-tags'
import { shortExcerpt } from '@/lib/publication-identity'

// Every confirmation on this page opens from a menu or a selection, so these
// four dialogs load when one is first opened instead of with the route, which
// sits at its budget.
const PostCancellationDialog = lazy(() =>
    import('@/components/post-cancellation-dialog').then(module => ({
        default: module.PostCancellationDialog,
    }))
)
const PostDeletionDialog = lazy(() =>
    import('@/components/post-deletion-dialog').then(module => ({
        default: module.PostDeletionDialog,
    }))
)
const PublicationBulkScheduleDialog = lazy(() =>
    import('@/components/publication-bulk-schedule-dialog').then(module => ({
        default: module.PublicationBulkScheduleDialog,
    }))
)
const PublicationBulkCancellationDialog = lazy(() =>
    import('@/components/publication-bulk-cancellation-dialog').then(module => ({
        default: module.PublicationBulkCancellationDialog,
    }))
)

// The approval list carries a date picker and appears on request, so it loads after the rows.
const PublicationApprovalRequests = lazy(() =>
    import('@/components/publication-approval-requests').then(module => ({
        default: module.PublicationApprovalRequests,
    }))
)
import { channelOrderOf } from '@/lib/publication-order'
import {
    defaultPublicationQueueSort,
    filterQueueByTags,
    filterQueuePublications,
    groupQueuePublicationsByPost,
    isQueueFilter,
    isPublicationQueueSort,
    prioritizeQueuePublications,
    queueRowState,
    firstScheduledAt,
    type PublicationQueueSort,
    type QueueFilter,
} from '@/lib/publication-queue'
import * as m from '@/paraglide/messages.js'

export function PublicationQueuePage({
    channelId,
    campaignId,
    initialFilter = 'all',
    initialSort,
    initialTagIds = [],
    initialView = 'posts',
    initialAssignedToMe = false,
}: {
    readonly channelId?: string
    readonly campaignId?: string
    readonly initialView?: 'queue' | 'posts'
    readonly initialFilter?: QueueFilter
    readonly initialSort?: PublicationQueueSort
    readonly initialTagIds?: readonly string[]
    readonly initialAssignedToMe?: boolean
}) {
    const { locale } = useLanguage()
    const queryClient = useQueryClient()
    const userId = useDashboardGlobal().session.user.id
    const { project, projectRole, channels } = useProjectDashboard()
    const { due, publications, publicationsNextCursor, publicationSummary } =
        useProjectPublicationData(project.id)
    const { loadingMorePublications, onLoadMorePublications } = useProjectPublicationPagination(
        project.id
    )
    const needsFirstChannel = channels.length === 0 && publications.length === 0
    const catalogQuery = useProjectTagCatalog(project.id)
    const projectTags = catalogQuery.data?.tags.filter(tag => tag.state === 'active') ?? []
    const campaignsQuery = useQuery({
        queryKey: projectQueryKeys.campaigns(project.id),
        queryFn: () => api.listCampaigns(project.id),
        enabled: project.marketingEnabled,
        staleTime: Number.POSITIVE_INFINITY,
        retry: 1,
    })
    const campaigns = campaignsQuery.data?.campaigns ?? []
    // A campaign filter only applies while marketing tools are on; a stale
    // one (deleted campaign, mode turned off) is dropped from the address.
    const selectedCampaignId = project.marketingEnabled ? campaignId : undefined
    const {
        clearError,
        error: actionError,
        onBulkEditPublications,
        onCancelPost,
        onCancelPublications,
        onDeletePost,
        onDeleteDraftPublication,
        onPurgePost,
        onRestorePost,
        onDuplicateDraftPublication,
        onDuplicatePost,
        onPublish,
        onConfirmPlanned,
        onRetryPublication,
        onReschedulePublications,
        onUndoPublish,
        pending,
    } = useProjectPublicationActions()
    const canEditProject = projectRole === 'owner' || projectRole === 'editor'
    const policyQuery = useProjectPostPolicy(project.id, canEditProject)
    const permissions = policyQuery.data?.permissions
    const trashQuery = useTrashedPosts(project.id)
    const trashedPosts = trashQuery.data?.posts ?? []
    const navigate = useNavigate({ from: '/dashboard/projects/$projectId/queue' })
    useEffect(() => {
        if (campaignId === undefined) return
        const stale =
            !project.marketingEnabled ||
            (campaignsQuery.isSuccess && !campaigns.some(campaign => campaign.id === campaignId))
        if (!stale) return
        void navigate({
            search: current => ({ ...current, campaignId: undefined }),
            replace: true,
        })
    }, [campaignId, campaigns, campaignsQuery.isSuccess, navigate, project.marketingEnabled])
    const [view, setView] = useState(initialView)
    useEffect(() => setView(initialView), [initialView])
    const [filter, setFilter] = useState<QueueFilter>(initialFilter)
    const [sort, setSort] = useState<PublicationQueueSort>(
        initialSort ?? defaultPublicationQueueSort(initialFilter)
    )
    const [tagIds, setTagIds] = useState<string[]>(() => [...initialTagIds])
    const [assignedToMe, setAssignedToMe] = useState(initialAssignedToMe)
    const [selectedPublicationIds, setSelectedPublicationIds] = useState<Set<string>>(
        () => new Set()
    )
    const [scheduleDialogOpen, setScheduleDialogOpen] = useState(false)
    const [bulkEditOpen, setBulkEditOpen] = useState(false)
    const [csvImportOpen, setCsvImportOpen] = useState(false)
    const [cancelDialogOpen, setCancelDialogOpen] = useState(false)
    const [draftToDelete, setDraftToDelete] = useState<string | null>(null)
    const [composerDiscardOpen, setComposerDiscardOpen] = useState(false)
    const [discardingComposer, setDiscardingComposer] = useState(false)
    const [postToCancel, setPostToCancel] = useState<{
        readonly postId: string
        readonly publications: readonly PublicationSummary[]
        /** False while the post's other channels, hidden by filters or paging, load. */
        readonly complete: boolean
        readonly error?: string
    } | null>(null)
    const [postToDelete, setPostToDelete] = useState<{
        readonly postId: string
        readonly publications: readonly PublicationSummary[]
        readonly complete: boolean
        readonly error?: string
    } | null>(null)
    // Deleting acts on the whole post, so the confirmation reads every channel, not the group's.
    const openPostDeletion = useCallback(
        async (postId: string, visible: readonly PublicationSummary[]) => {
            clearError()
            setPostToDelete({ postId, publications: visible, complete: false })
            try {
                const all = await loadPostPublications(project.id, postId)
                setPostToDelete(current =>
                    current?.postId === postId
                        ? { postId, publications: all, complete: true }
                        : current
                )
            } catch (error) {
                setPostToDelete(current =>
                    current?.postId === postId
                        ? { ...current, error: formatApiError(error) }
                        : current
                )
            }
        },
        [clearError, project.id]
    )
    // A group shows only the loaded, filtered channels; "Cancel all" confirms the whole post.
    const openPostCancellation = useCallback(
        async (postId: string, visible: readonly PublicationSummary[]) => {
            clearError()
            // The same post can be reopened before this lookup finishes.
            const opening = { postId, publications: visible, complete: false }
            setPostToCancel(opening)
            try {
                const scheduled = (await loadPostPublications(project.id, postId)).filter(
                    publication => publication.state === 'scheduled'
                )
                setPostToCancel(current =>
                    current === opening
                        ? { postId, publications: scheduled, complete: true }
                        : current
                )
            } catch (error) {
                setPostToCancel(current =>
                    current === opening ? { ...current, error: formatApiError(error) } : current
                )
            }
        },
        [clearError, project.id]
    )
    useEffect(() => {
        startTransition(() => {
            setFilter(initialFilter)
            setSort(initialSort ?? defaultPublicationQueueSort(initialFilter))
        })
        setSelectedPublicationIds(new Set())
    }, [channelId, initialFilter, initialSort])
    const initialTagIdsKey = initialTagIds.join('\u0000')
    useEffect(() => {
        setTagIds(initialTagIdsKey === '' ? [] : initialTagIdsKey.split('\u0000'))
        setSelectedPublicationIds(new Set())
    }, [initialTagIdsKey])
    useEffect(() => {
        setAssignedToMe(initialAssignedToMe)
        setSelectedPublicationIds(new Set())
    }, [initialAssignedToMe])
    const duePublicationIds = useMemo(() => new Set(due.map(publication => publication.id)), [due])
    const browserSignedOutPublicationIds = useMemo(
        () =>
            new Set(
                due
                    .filter(publication => publication.dueReason === 'browser_signed_out')
                    .map(publication => publication.id)
            ),
        [due]
    )
    const channelsById = useMemo(
        () => new Map(channels.map(channel => [channel.id, channel])),
        [channels]
    )
    const channelOrder = useMemo(() => channelOrderOf(channels), [channels])
    const channel = channels.find(item => item.id === channelId)
    const hasActiveFilters =
        !!channelId ||
        !!selectedCampaignId ||
        tagIds.length > 0 ||
        filter === 'manual' ||
        assignedToMe
    // The author's unfinished composer draft is a server draft like any other (PUB-10):
    // the queue lists it in Drafts instead of the composer hiding it.
    const composerDraftQuery = useQuery({
        queryKey: ['publication-composer-draft', project.id, userId],
        queryFn: () => api.getPublicationComposerDraft(project.id, userId),
        staleTime: 0,
        retry: 1,
    })
    const composerDraft = composerDraftQuery.data?.draft ?? null
    // The Assigned-to-me filter is team machinery: solo projects never see it.
    const membersQuery = useQuery({
        queryKey: ['project-members', project.id],
        queryFn: () => api.listProjectMembers(project.id),
    })
    const teamProject = (membersQuery.data?.members.length ?? 0) > 1
    const composerDraftVisible =
        composerDraft !== null &&
        canEditProject &&
        (filter === 'all' || filter === 'draft') &&
        channelId === undefined &&
        selectedCampaignId === undefined &&
        tagIds.length === 0
    const composerDraftItem = useMemo(
        () =>
            composerDraftVisible
                ? (() => {
                      const content = composerDraft.content
                      const targetText =
                          content.publicationTargets.find(target => target.content.trim() !== '')
                              ?.content ?? ''
                      const bodyText =
                          content.postContent.trim() !== '' ? content.postContent : targetText
                      const labelled = content.postTitle.trim() !== '' || bodyText.trim() !== ''
                      const title =
                          content.postTitle.trim() !== ''
                              ? content.postTitle.trim()
                              : bodyText.trim() !== ''
                                ? shortExcerpt(bodyText, 90)
                                : content.sourceMedia.length > 0
                                  ? m.publication_media_count({
                                        count: formatMessageNumber(content.sourceMedia.length),
                                    })
                                  : m.publication_untitled()
                      return {
                          id: composerDraft.id,
                          projectId: project.id,
                          updatedAt: composerDraft.updatedAt,
                          title,
                          excerpt:
                              labelled && content.postTitle.trim() !== '' && bodyText.trim() !== ''
                                  ? shortExcerpt(bodyText, 140)
                                  : null,
                          channelIds: [
                              ...new Set(
                                  content.publicationTargets
                                      .map(target => target.channelId)
                                      .filter(channelId => channelId !== '')
                              ),
                          ],
                          hasMedia: content.sourceMedia.length > 0,
                      }
                  })()
                : undefined,
        [composerDraft, composerDraftVisible, project.id]
    )
    const queueHasWork =
        publicationSummary.total > 0 ||
        composerDraft !== null ||
        hasActiveFilters ||
        filter !== 'all' ||
        trashedPosts.length > 0
    // One scope set per queue, whatever tab is open (QA1A-25). Every tab states what it lists
    // from these rows, so no count can promise rows the list does not hold, and no row is
    // counted twice. The server pages the set when a filter narrows it.
    const useServerQueue =
        tagIds.length > 0 ||
        sort !== 'queue' ||
        channelId !== undefined ||
        selectedCampaignId !== undefined ||
        assignedToMe
    const queueQuery = useInfiniteQuery({
        queryKey: [
            ...projectQueryKeys.publicationQueues(project.id),
            channelId,
            selectedCampaignId,
            sort,
            tagIds.join('\u0000'),
            assignedToMe ? 'assignee:me' : 'assignee:any',
        ],
        queryFn: ({ pageParam }: { pageParam: string | undefined }) =>
            api.listPublications(project.id, {
                cursor: pageParam,
                channelId,
                assignee: assignedToMe ? 'me' : undefined,
                campaignId: selectedCampaignId,
                // 50 rows bounds one gesture's mount work at ~1.3 ms/row.
                limit: 50,
                sort,
                tagIds: tagIds.length > 0 ? tagIds : undefined,
                // The tab counts are computed from the loaded rows, so these
                // pages never read their summary; skip the counts read, which
                // scans the whole filtered set on every page.
                includeSummary: false,
            }),
        initialPageParam: undefined as string | undefined,
        getNextPageParam: (page: { nextCursor: string | null }) => page.nextCursor ?? undefined,
        enabled: useServerQueue,
        staleTime: Number.POSITIVE_INFINITY,
        retry: 1,
    })
    // Memoized derivations: with 1,000+ loaded rows these arrays feed the
    // agenda's section memo, so a fresh array per render would re-render
    // every row on any page-local state change (selection, search typing).
    const scopePublications = useMemo(
        () =>
            useServerQueue
                ? (queueQuery.data?.pages.flatMap(page => page.publications) ?? [])
                : publications,
        [publications, queueQuery.data, useServerQueue]
    )
    const taggedPublications = useMemo(
        () => filterQueueByTags(scopePublications, tagIds),
        [scopePublications, tagIds]
    )
    const filterCounts = useMemo(
        () =>
            queueTabCounts({
                composerDraftRows: composerDraftItem === undefined ? 0 : 1,
                duePublicationIds,
                publications: taggedPublications,
                trashedRows: trashedPosts.length,
                view,
            }),
        [composerDraftItem, duePublicationIds, taggedPublications, trashedPosts.length, view]
    )
    // Every tab states its number, the empty ones included (QA1A-12): a tab without one,
    // next to tabs that have one, reads as "not counted" rather than as "empty". History
    // and the trash stay out until they hold something.
    // The first six tabs are the active queue and add up to All (QA1A-25); cancelled work and
    // the trash are separate lists, drawn after a divider so no one reads them as part of it.
    const queueTabs: readonly {
        count: number
        history?: boolean
        label: string
        value: QueueFilter
    }[] = [
        { count: filterCounts.all, label: m.queue_all(), value: 'all' },
        { count: filterCounts.attention, label: m.queue_attention(), value: 'attention' },
        { count: filterCounts.scheduled, label: m.queue_scheduled(), value: 'scheduled' },
        { count: filterCounts.planned, label: m.queue_planned_tab(), value: 'planned' },
        { count: filterCounts.draft, label: m.queue_drafts(), value: 'draft' },
        { count: filterCounts.published, label: m.queue_published(), value: 'published' },
        ...(filterCounts.cancelled > 0 || filter === 'cancelled'
            ? [
                  {
                      count: filterCounts.cancelled,
                      history: true,
                      label: m.queue_cancelled(),
                      value: 'cancelled' as const,
                  },
              ]
            : []),
        ...(filterCounts.deleted > 0 || filter === 'deleted'
            ? [
                  {
                      count: filterCounts.deleted,
                      history: true,
                      label: m.queue_deleted(),
                      value: 'deleted' as const,
                  },
              ]
            : []),
    ]
    const filteredPublications = useMemo(
        () => queueTabPublications(taggedPublications, duePublicationIds, view, filter),
        [duePublicationIds, filter, taggedPublications, view]
    )
    const visiblePublications = useMemo(
        () =>
            sort === 'queue'
                ? prioritizeQueuePublications(filteredPublications, duePublicationIds)
                : filteredPublications,
        [duePublicationIds, filteredPublications, sort]
    )
    // Only a first read has nothing to keep on screen. A refetch of a list that is
    // already shown keeps its rows, so it never falls back to a placeholder.
    const queueFirstRead = useServerQueue && queueQuery.isPending
    const loadingMore = useServerQueue ? queueQuery.isFetchingNextPage : loadingMorePublications
    const selectedPublications = useMemo(
        () => visiblePublications.filter(publication => selectedPublicationIds.has(publication.id)),
        [selectedPublicationIds, visiblePublications]
    )
    // Actions act on publications, the bar counts the rows a person ticked (QA1A-13).
    const selectedCount = selectedPublications.length
    const selectedRows = queueSelectionRowCount(selectedPublications, view)
    // The composer draft joins the same selection by its draft id (verify-01):
    // its row carries the same checkbox as a saved draft.
    const composerDraftSelected =
        composerDraftItem !== undefined && selectedPublicationIds.has(composerDraftItem.id)
    const selectionCount = selectedRows + (composerDraftSelected ? 1 : 0)
    const allVisibleSelected =
        visiblePublications.length > 0 &&
        selectedCount === visiblePublications.length &&
        (composerDraftItem === undefined || composerDraftSelected)
    const canRescheduleSelection =
        selectedCount > 0 &&
        selectedPublications.every(publication => publication.state === 'scheduled')
    const canCancelSelection = canRescheduleSelection

    /** A row is a post (every visible channel of it) or one channel. */
    const changeRowSelection = useCallback(
        (rows: readonly PublicationSummary[], selected: boolean) => {
            setSelectedPublicationIds(current => {
                const next = new Set(current)
                for (const publication of rows) {
                    if (selected) next.add(publication.id)
                    else next.delete(publication.id)
                }
                return next
            })
        },
        []
    )
    const toggleComposerDraftSelection = useCallback(
        (selected: boolean) => {
            if (composerDraftItem === undefined) return
            setSelectedPublicationIds(current => {
                const next = new Set(current)
                if (selected) next.add(composerDraftItem.id)
                else next.delete(composerDraftItem.id)
                return next
            })
        },
        [composerDraftItem]
    )

    function toggleAllVisiblePublications() {
        setSelectedPublicationIds(current => {
            const next = new Set(current)
            if (allVisibleSelected) {
                for (const publication of visiblePublications) next.delete(publication.id)
                if (composerDraftItem !== undefined) next.delete(composerDraftItem.id)
            } else {
                for (const publication of visiblePublications) next.add(publication.id)
                if (composerDraftItem !== undefined) next.add(composerDraftItem.id)
            }
            return next
        })
    }

    function clearPublicationSelection() {
        setSelectedPublicationIds(new Set())
    }

    async function rescheduleSelection(scheduledAt: number): Promise<boolean> {
        const succeeded = await onReschedulePublications(
            selectedPublications.map(publication => publication.id),
            scheduledAt,
            undefined,
            undefined,
            { undo: selectedPublications }
        )
        if (succeeded) clearPublicationSelection()
        return succeeded
    }

    async function cancelSelection(): Promise<boolean> {
        const succeeded = await onCancelPublications(
            selectedPublications.map(publication => publication.id)
        )
        if (succeeded) clearPublicationSelection()
        return succeeded
    }

    async function deleteDraft(): Promise<boolean> {
        if (draftToDelete === null) return false
        const succeeded = await onDeleteDraftPublication(draftToDelete)
        if (succeeded) {
            setDraftToDelete(null)
            clearPublicationSelection()
        }
        return succeeded
    }

    async function discardComposerDraft(): Promise<boolean> {
        if (composerDraft === null || discardingComposer) return false
        setDiscardingComposer(true)
        try {
            await api.deletePublicationComposerDraft(
                project.id,
                composerDraft.revision,
                composerDraft.id,
                userId
            )
            await queryClient.invalidateQueries({
                queryKey: ['publication-composer-draft', project.id, userId],
            })
            clearPublicationSelection()
            return true
        } catch (caught) {
            toast.add({ title: formatApiError(caught), type: 'error' })
            return false
        } finally {
            setDiscardingComposer(false)
        }
    }

    const duplicatePost = useCallback(
        (postId: string) => {
            void onDuplicatePost(postId).then(copy => {
                if (copy === null) return
                void navigate({
                    to: '/dashboard/projects/$projectId/posts/$postId',
                    params: { projectId: project.id, postId: copy },
                })
            })
        },
        [navigate, onDuplicatePost, project.id]
    )
    const duplicateDraft = useCallback(
        (publicationId: string) => {
            void onDuplicateDraftPublication(publicationId).then(publication => {
                if (publication === null) return
                void navigate({
                    to: '/dashboard/projects/$projectId/publications/$publicationId',
                    params: {
                        projectId: project.id,
                        publicationId: publication.id,
                    },
                })
            })
        },
        [navigate, onDuplicateDraftPublication, project.id]
    )

    const askDeleteDraft = useCallback((publication: PublicationSummary) => {
        setDraftToDelete(publication.id)
    }, [])
    const askCancelPost = useCallback(
        (postId: string, visible: readonly PublicationSummary[]) => {
            void openPostCancellation(postId, visible)
        },
        [openPostCancellation]
    )
    const askDeletePost = useCallback(
        (postId: string, visible: readonly PublicationSummary[]) => {
            void openPostDeletion(postId, visible)
        },
        [openPostDeletion]
    )
    const askDiscardComposerDraft = useCallback(() => {
        setComposerDiscardOpen(true)
    }, [])
    // Stable identity so memoized agenda rows skip re-rendering when only
    // selection or another page-local state changes (1000+ loaded rows).
    const agendaActions = useMemo<QueueAgendaActions>(
        () => ({
            onPublish: canEditProject ? onPublish : undefined,
            onUndoPublish: canEditProject ? onUndoPublish : undefined,
            onRetry: canEditProject ? onRetryPublication : undefined,
            onConfirmPlanned: canEditProject ? onConfirmPlanned : undefined,
            onDeleteDraft: canEditProject ? askDeleteDraft : undefined,
            onDuplicateDraft: canEditProject ? duplicateDraft : undefined,
            onDuplicatePost: canEditProject ? duplicatePost : undefined,
            onCancelPost: canEditProject ? askCancelPost : undefined,
            onDeletePost: canEditProject ? askDeletePost : undefined,
            onDiscardComposerDraft: canEditProject ? askDiscardComposerDraft : undefined,
        }),
        [
            askCancelPost,
            askDeleteDraft,
            askDeletePost,
            askDiscardComposerDraft,
            canEditProject,
            duplicateDraft,
            duplicatePost,
            onConfirmPlanned,
            onPublish,
            onRetryPublication,
            onUndoPublish,
        ]
    )

    function changeTags(nextTagIds: string[]) {
        setTagIds(nextTagIds)
        clearPublicationSelection()
        void navigate({
            search: current => ({
                ...current,
                tagIds: nextTagIds.length > 0 ? nextTagIds : undefined,
            }),
        })
    }
    function changeAssignedToMe(next: boolean) {
        setAssignedToMe(next)
        clearPublicationSelection()
        void navigate({
            search: current => ({
                ...current,
                assignee: next ? ('me' as const) : undefined,
            }),
        })
    }
    const queueFilterGroups: FilterGroup[] = [
        {
            anyValue: 'all',
            id: 'delivery',
            label: m.queue_delivery_filter(),
            onChange: values => changeFilter(values[0] === 'manual' ? 'manual' : 'all'),
            options: [
                { label: m.queue_all_delivery_modes(), value: 'all' },
                { label: m.queue_manual_delivery_mode(), value: 'manual' },
            ],
            selected: [filter === 'manual' ? 'manual' : 'all'],
        },
        {
            id: 'tags',
            label: m.taxonomy_tags(),
            multiple: true,
            onChange: changeTags,
            options: projectTags.map(tag => ({ label: tag.name, value: tag.id })),
            selected: tagIds,
        },
        ...(project.marketingEnabled && campaigns.length > 0
            ? [
                  {
                      anyValue: 'all',
                      id: 'campaign',
                      label: m.campaign_filter_label(),
                      onChange: (values: string[]) =>
                          changeCampaign(values[0] === 'all' ? undefined : values[0]),
                      options: [
                          { label: m.campaign_filter_all(), value: 'all' },
                          ...campaigns.map(campaign => ({
                              label: campaign.name,
                              value: campaign.id,
                          })),
                      ],
                      selected: [selectedCampaignId ?? 'all'],
                  },
              ]
            : []),
        ...(teamProject
            ? [
                  {
                      anyValue: 'all',
                      id: 'assignee',
                      label: m.queue_assignee_filter_label(),
                      onChange: (values: string[]) => changeAssignedToMe(values[0] === 'me'),
                      options: [
                          { label: m.queue_assignee_everyone_label(), value: 'all' },
                          { label: m.queue_assigned_to_me_label(), value: 'me' },
                      ],
                      selected: [assignedToMe ? 'me' : 'all'],
                  },
              ]
            : []),
    ]

    function changeCampaign(next: string | undefined) {
        startTransition(() => {
            clearPublicationSelection()
            void navigate({
                search: current => ({
                    ...current,
                    campaignId: next,
                }),
            })
        })
    }

    function changeFilter(nextFilter: QueueFilter) {
        // Transition: the tab control paints immediately; the list
        // re-sorts without blocking the input that asked for it. The
        // navigation rides along: an urgent search-param update would flush
        // the transition synchronously and block the paint again.
        startTransition(() => {
            setFilter(nextFilter)
            clearPublicationSelection()
            void navigate({
                search: current => ({
                    ...current,
                    filter: nextFilter === 'all' ? undefined : nextFilter,
                }),
            })
        })
    }

    return (
        <PageFrame
            action={
                canEditProject ? (
                    <>
                        {/* The page action is the page's own job (ADR-103 §2/§5): writing the
                            next post leads, and the spreadsheet import follows it as a quiet
                            control rather than sharing its weight (QA1A-10). */}
                        {channels.length > 0 ? (
                            <Button
                                aria-label={m.csv_import_open()}
                                onClick={() => setCsvImportOpen(true)}
                                variant="ghost">
                                <UploadIcon aria-hidden="true" />
                                <span className="max-page-sm:sr-only">{m.csv_import_open()}</span>
                            </Button>
                        ) : null}
                        {needsFirstChannel ? (
                            <Button
                                nativeButton={false}
                                render={
                                    <Link
                                        params={{ projectId: project.id }}
                                        search={{ add: true }}
                                        to="/dashboard/projects/$projectId/channels"
                                    />
                                }>
                                <AddIcon aria-hidden="true" />
                                {m.channel_add()}
                            </Button>
                        ) : (
                            // JRN-04: a desk keeps creation in the sidebar rail; the header
                            // gives the narrow page the same action, where the rail is a
                            // drawer. The import stays a quiet control either way. The phone
                            // header action is the Overview one, control for control, so the
                            // two pages cannot drift apart (QA 0.8.0 S1).
                            <Button
                                className="md:hidden"
                                nativeButton={false}
                                render={
                                    <Link
                                        params={{ projectId: project.id }}
                                        search={{ date: undefined }}
                                        to="/dashboard/projects/$projectId/publications/new"
                                    />
                                }>
                                <AddIcon aria-hidden="true" />
                                {m.overview_new_publication()}
                            </Button>
                        )}
                    </>
                ) : undefined
            }
            aside={<PlanningViews view="list" />}
            title={m.planning_title()}>
            {canEditProject ? (
                <Suspense fallback={null}>
                    <PublicationApprovalRequests
                        projectId={project.id}
                        timeZone={project.timeZone}
                    />
                </Suspense>
            ) : null}

            {/* Q5: no tabs or filters while there is nothing to filter. */}
            {queueHasWork ? (
                <>
                    <div className="mt-5 min-w-0" data-queue-controls="true">
                        <Tabs
                            aria-label={m.queue_filters()}
                            className="min-w-0 max-w-full"
                            value={filter === 'manual' ? null : filter}
                            onValueChange={value => {
                                if (!isQueueFilter(value)) return
                                if (value === 'manual') return
                                changeFilter(value)
                            }}>
                            <TabsList variant="line">
                                {queueTabs.map(tab => (
                                    <TabsTrigger
                                        aria-label={m.queue_filter_aria({
                                            count: formatNumber(tab.count, locale),
                                            label: tab.label,
                                        })}
                                        className={
                                            // The rule that says the sum has ended (QA1A-25).
                                            tab.history === true
                                                ? 'border-s border-border ps-4'
                                                : undefined
                                        }
                                        data-queue-tab-history={tab.history === true || undefined}
                                        key={tab.value}
                                        value={tab.value}>
                                        {tab.label}{' '}
                                        <span className="text-xs font-normal tabular-nums text-muted-foreground">
                                            {formatNumber(tab.count, locale)}
                                        </span>
                                    </TabsTrigger>
                                ))}
                            </TabsList>
                        </Tabs>
                    </div>

                    {/* Filters, the view and the order appear only over work they can act on
                        (ADR-103 §2, QA1A-12): an empty tab keeps its empty state and its
                        active conditions, not a toolbar of controls that change nothing. */}
                    {filter !== 'deleted' &&
                    (visiblePublications.length > 0 || composerDraftItem !== undefined) ? (
                        <div
                            aria-label={m.queue_delivery_filter()}
                            className="mt-4 flex min-w-0 flex-wrap items-center gap-2"
                            role="toolbar">
                            {/* Q1: a visible two-state switch instead of an unlabelled menu. */}
                            <div
                                aria-label={m.queue_view_label()}
                                className="flex items-center rounded-md bg-muted p-0.5"
                                role="group">
                                {(['posts', 'queue'] as const).map(option => (
                                    <Button
                                        aria-pressed={view === option}
                                        className={
                                            view === option
                                                ? 'bg-surface-raised font-semibold text-foreground shadow-none hover:bg-surface-raised'
                                                : 'text-muted-foreground'
                                        }
                                        key={option}
                                        onClick={() => {
                                            startTransition(() => {
                                                setView(option)
                                                void navigate({
                                                    search: current => ({
                                                        ...current,
                                                        view:
                                                            option === 'queue'
                                                                ? 'channels'
                                                                : undefined,
                                                    }),
                                                })
                                            })
                                        }}
                                        size="sm"
                                        type="button"
                                        variant="ghost">
                                        {option === 'posts'
                                            ? m.queue_view_posts()
                                            : m.queue_view_queue()}
                                    </Button>
                                ))}
                            </div>
                            <div className="ms-auto flex items-center gap-1">
                                {channelId ? (
                                    <Button
                                        variant="outline"
                                        size="sm"
                                        onClick={() =>
                                            void navigate({
                                                search: current => ({
                                                    ...current,
                                                    channelId: undefined,
                                                }),
                                            })
                                        }>
                                        {channel?.name ?? m.nav_channels()}, {m.common_clear()}
                                    </Button>
                                ) : null}
                                <FilterMenu groups={queueFilterGroups} />
                                <SortMenu
                                    onChange={value => {
                                        if (!isPublicationQueueSort(value)) return
                                        startTransition(() => {
                                            setSort(value)
                                            clearPublicationSelection()
                                            void navigate({
                                                search: current => ({
                                                    ...current,
                                                    sort: value === 'queue' ? undefined : value,
                                                }),
                                            })
                                        })
                                    }}
                                    options={queueSortOptions(filter)}
                                    value={sort}
                                />
                            </div>
                        </div>
                    ) : null}
                    <div className="mt-3 empty:hidden">
                        <ActiveFilters groups={queueFilterGroups} />
                    </div>

                    {/* The selection floats like the calendar's; the toolbar never changes shape. */}
                    {selectionCount > 0 ? (
                        <div
                            className="fixed bottom-5 left-1/2 z-40 w-[min(48rem,calc(100vw-2rem))] -translate-x-1/2"
                            data-queue-selection-bar="true">
                            <BulkActionBar
                                actions={[
                                    // Bulk edit acts on publications only. The composer
                                    // draft in the same selection keeps its own discard
                                    // action below and is never edited or dropped here.
                                    ...(selectedCount > 0
                                        ? [
                                              {
                                                  icon: <PenIcon aria-hidden="true" />,
                                                  id: 'bulk-edit',
                                                  label: m.queue_bulk_edit_button(),
                                                  onSelect: () => setBulkEditOpen(true),
                                              },
                                          ]
                                        : []),
                                    {
                                        disabled: !canRescheduleSelection,
                                        disabledReason: m.queue_reschedule_only_scheduled(),
                                        icon: <CalendarAddIcon aria-hidden="true" />,
                                        id: 'reschedule',
                                        label: m.queue_reschedule(),
                                        onSelect: () => setScheduleDialogOpen(true),
                                    },
                                    {
                                        disabled: !canCancelSelection,
                                        disabledReason: m.queue_cancel_only_scheduled(),
                                        icon: <TrashBinMinimalisticIcon aria-hidden="true" />,
                                        id: 'cancel',
                                        label: m.queue_cancel(),
                                        onSelect: () => setCancelDialogOpen(true),
                                        variant: 'destructive',
                                    },
                                    // The composer draft is the one selected row the
                                    // scheduled-only actions cannot touch (verify-01).
                                    ...(composerDraftSelected
                                        ? [
                                              {
                                                  disabled: discardingComposer,
                                                  icon: (
                                                      <TrashBinMinimalisticIcon aria-hidden="true" />
                                                  ),
                                                  id: 'discard-composer-draft',
                                                  label: m.queue_discard_draft(),
                                                  onSelect: () => setComposerDiscardOpen(true),
                                                  variant: 'destructive' as const,
                                              },
                                          ]
                                        : []),
                                ]}
                                ariaLabel={
                                    composerDraftSelected
                                        ? selectedCount > 0
                                            ? m.queue_bulk_selection_actions()
                                            : m.queue_bulk_draft_actions()
                                        : m.queue_bulk_actions()
                                }
                                allSelected={allVisibleSelected}
                                clearLabel={m.queue_clear_selection()}
                                onClear={clearPublicationSelection}
                                onToggleAll={toggleAllVisiblePublications}
                                toggleAllLabel={m.queue_select_all_visible()}
                                selectedCount={selectionCount}
                                selectionSummary={
                                    // Named for what was ticked: posts in By post, publications
                                    // in By channel (QA1A-13).
                                    composerDraftSelected
                                        ? m.queue_selected_items({
                                              count: selectionCount,
                                          })
                                        : view === 'posts'
                                          ? m.queue_selected_posts({
                                                count: selectionCount,
                                            })
                                          : m.queue_selected_publications({
                                                count: selectionCount,
                                            })
                                }
                            />
                        </div>
                    ) : null}
                </>
            ) : null}

            <section className="min-w-0" data-queue-publication-list="true">
                {filter === 'deleted' ? (
                    trashQuery.isError ? (
                        <QueryErrorState onRetry={() => void trashQuery.refetch()} />
                    ) : trashQuery.data ? (
                        <PostTrashList
                            canPurge={permissions?.canPurgePosts ?? false}
                            canRemovePublished={permissions?.canRemovePublishedPosts ?? false}
                            canRestore={canEditProject}
                            channels={channels}
                            error={actionError}
                            onPurge={onPurgePost}
                            onRestore={onRestorePost}
                            pending={pending}
                            posts={trashQuery.data.posts}
                            retentionDays={trashQuery.data.retentionDays}
                            timeZone={project.timeZone}
                        />
                    ) : (
                        <PublicationListSkeleton rows={5} />
                    )
                ) : queueQuery.isError && useServerQueue ? (
                    <QueryErrorState onRetry={() => void queueQuery.refetch()} />
                ) : queueFirstRead ? (
                    <PublicationListSkeleton />
                ) : visiblePublications.length === 0 && composerDraftItem === undefined ? (
                    <EmptyState
                        action={
                            hasActiveFilters ? (
                                <Button
                                    onClick={() => {
                                        const nextFilter = filter === 'manual' ? 'all' : filter
                                        setTagIds([])
                                        startTransition(() => {
                                            setFilter(nextFilter)
                                            setSort(defaultPublicationQueueSort(nextFilter))
                                        })
                                        clearPublicationSelection()
                                        void navigate({
                                            search: current => ({
                                                ...current,
                                                // Every filter the button clears, the address
                                                // drops too (audit Q5): a channel filter left in
                                                // the address kept the list empty after a reload.
                                                channelId: undefined,
                                                campaignId: undefined,
                                                filter:
                                                    nextFilter === 'all' ? undefined : nextFilter,
                                                sort: undefined,
                                                tagIds: undefined,
                                            }),
                                        })
                                    }}
                                    size="sm"
                                    variant="ghost">
                                    {m.filter_clear_all()}
                                </Button>
                            ) : filter === 'all' ? (
                                // The header already offers Add channel while no channel
                                // exists; this action fills only the desktop gap where
                                // the header New post button stays hidden.
                                !canEditProject || needsFirstChannel ? null : (
                                    <Button
                                        className="max-md:hidden"
                                        nativeButton={false}
                                        render={
                                            <Link
                                                params={{ projectId: project.id }}
                                                search={{ date: undefined }}
                                                to="/dashboard/projects/$projectId/publications/new"
                                            />
                                        }>
                                        <AddIcon aria-hidden="true" />
                                        {m.overview_new_publication()}
                                    </Button>
                                )
                            ) : (
                                <Button
                                    onClick={() => {
                                        startTransition(() => setFilter('all'))
                                        void navigate({
                                            search: current => ({
                                                ...current,
                                                filter: undefined,
                                            }),
                                        })
                                    }}
                                    size="sm"
                                    variant="ghost">
                                    {m.queue_show_all()}
                                </Button>
                            )
                        }
                        description={
                            needsFirstChannel && filter === 'all'
                                ? m.channels_empty_description()
                                : queueEmptyDescription(filter)
                        }
                        illustration={queueEmptyIllustration(filter)}
                        layout="default"
                        title={
                            needsFirstChannel && filter === 'all'
                                ? m.overview_setup_channels_title()
                                : queueEmptyTitle(filter)
                        }
                        className="mt-4"
                        data-publication-empty-state="true"
                    />
                ) : (
                    <QueueAgenda
                        key={`${filter}:${view}:${sort}`}
                        error={actionError}
                        actions={agendaActions}
                        channelOrder={channelOrder}
                        channelsById={channelsById}
                        composerDraft={composerDraftItem}
                        browserSignedOutPublicationIds={browserSignedOutPublicationIds}
                        duePublicationIds={duePublicationIds}
                        onToggleSelection={canEditProject ? changeRowSelection : undefined}
                        composerDraftSelected={composerDraftSelected}
                        onToggleComposerDraft={
                            canEditProject ? toggleComposerDraftSelection : undefined
                        }
                        pending={pending}
                        publications={visiblePublications}
                        readOnly={!canEditProject}
                        selectedPublicationIds={selectedPublicationIds}
                        sort={sort}
                        timeZone={project.timeZone}
                        view={view}
                    />
                )}
                {filter !== 'deleted' &&
                !queueQuery.isError &&
                (useServerQueue ? queueQuery.hasNextPage : publicationsNextCursor !== null) ? (
                    <div className="mt-5 flex justify-center">
                        {/* A blocking action keeps its label and shows that it is working,
                            instead of renaming itself to a loading placeholder (audit S19). */}
                        <Button
                            aria-busy={loadingMore}
                            disabled={loadingMore}
                            onClick={() => {
                                if (useServerQueue) void queueQuery.fetchNextPage()
                                else void onLoadMorePublications()
                            }}
                            variant="secondary">
                            {loadingMore ? (
                                <RefreshIcon
                                    aria-hidden="true"
                                    className="animate-spin motion-reduce:animate-none"
                                />
                            ) : null}
                            {m.queue_load_more()}
                        </Button>
                    </div>
                ) : null}
            </section>

            <PublicationBulkEditDialog
                open={bulkEditOpen}
                onOpenChange={setBulkEditOpen}
                publications={selectedPublications}
                tags={projectTags}
                channels={channels
                    .filter(channel => channel.state === undefined || channel.state === 'active')
                    .map(channel => ({ id: channel.id, name: channel.name }))}
                onApply={input => onBulkEditPublications(input)}
                onApplied={appliedCount => {
                    clearPublicationSelection()
                    toast.add({
                        title: m.queue_bulk_edit_applied_message({
                            count: appliedCount,
                        }),
                        type: 'success',
                    })
                }}
            />
            <Suspense fallback={null}>
                <PublicationBulkScheduleDialog
                    open={scheduleDialogOpen}
                    onOpenChange={setScheduleDialogOpen}
                    onSchedule={rescheduleSelection}
                    pending={pending}
                    currentScheduledAt={firstScheduledAt(selectedPublications)}
                    publicationCount={selectedCount}
                    selectedCount={selectedRows}
                    timeZone={project.timeZone}
                />
                <PublicationBulkCancellationDialog
                    open={cancelDialogOpen}
                    onCancel={cancelSelection}
                    onOpenChange={setCancelDialogOpen}
                    pending={pending}
                    selectedCount={selectedCount}
                />
            </Suspense>
            <Suspense fallback={null}>
                <PostCancellationDialog
                    open={postToCancel !== null}
                    onOpenChange={open => {
                        if (!open) setPostToCancel(null)
                    }}
                    pending={pending || (postToCancel !== null && !postToCancel.complete)}
                    error={postToCancel ? (postToCancel.error ?? actionError) : null}
                    channels={(postToCancel?.publications ?? []).map(publication => ({
                        publicationId: publication.id,
                        channel: channels.find(channel => channel.id === publication.channelId) ?? {
                            id: publication.channelId,
                            name: publication.channelName,
                            profileId: '',
                            imageUrl: null,
                        },
                    }))}
                    onConfirm={async () => {
                        if (postToCancel === null || !postToCancel.complete) return false
                        const succeeded = await onCancelPost(
                            postToCancel.postId,
                            postToCancel.publications.map(publication => publication.id)
                        )
                        if (succeeded) clearPublicationSelection()
                        return succeeded
                    }}
                />
            </Suspense>
            <Suspense fallback={null}>
                <PostDeletionDialog
                    open={postToDelete !== null}
                    onOpenChange={open => {
                        if (!open) setPostToDelete(null)
                    }}
                    pending={pending}
                    complete={postToDelete?.complete ?? false}
                    error={postToDelete ? (postToDelete.error ?? actionError) : null}
                    canRemovePublished={permissions?.canRemovePublishedPosts ?? false}
                    retentionDays={trashQuery.data?.retentionDays}
                    channels={(postToDelete?.publications ?? []).map(publication => ({
                        publication,
                        channel: channels.find(channel => channel.id === publication.channelId) ?? {
                            id: publication.channelId,
                            name: publication.channelName,
                            profileId: '',
                            imageUrl: null,
                        },
                    }))}
                    onConfirm={async (publishedIds, scheduledIds) => {
                        if (postToDelete === null || !postToDelete.complete) return false
                        const succeeded = await onDeletePost(
                            postToDelete.postId,
                            publishedIds,
                            scheduledIds
                        )
                        if (succeeded) clearPublicationSelection()
                        return succeeded
                    }}
                />
            </Suspense>
            <PostCsvImportDialog
                channels={channels.filter(channel => channel.state === 'active')}
                onOpenChange={setCsvImportOpen}
                open={csvImportOpen}
                projectId={project.id}
                timeZone={project.timeZone}
            />
            <PublicationDraftDeletionDialog
                open={draftToDelete !== null}
                onDelete={deleteDraft}
                onOpenChange={open => {
                    if (!open) setDraftToDelete(null)
                }}
                pending={pending}
            />
            <PublicationDraftDeletionDialog
                open={composerDiscardOpen}
                onDelete={discardComposerDraft}
                onOpenChange={setComposerDiscardOpen}
                pending={pending || discardingComposer}
                title={m.queue_discard_draft_title()}
                description={m.queue_discard_draft_description()}
                submitLabel={m.queue_discard_draft()}
            />
        </PageFrame>
    )
}

/**
 * How many rows a selection covers (QA1A-13). One post fanned out to two channels is one
 * ticked row in By post and two in By channel, which is what the bar must say; the actions
 * behind it still act on every publication of the ticked rows.
 */
export function queueSelectionRowCount(
    publications: readonly { readonly postId: string }[],
    view: 'posts' | 'queue'
) {
    return view === 'posts'
        ? new Set(publications.map(publication => publication.postId)).size
        : publications.length
}

/**
 * The one state tab a row belongs to (QA1A-25).
 *
 * A tab says how many rows it lists, so a row is counted in exactly one of them: first where it
 * needs a hand, then by the state it leads with, the same word the row prints. A post fanned
 * out to two channels that went two ways is one row in one tab, never a row in two tabs whose
 * numbers then sum to more than All.
 */
export type QueueTabBucket =
    | 'attention'
    | 'planned'
    | 'scheduled'
    | 'draft'
    | 'published'
    | 'cancelled'

export function queueRowBucket(
    publications: readonly PublicationSummary[],
    duePublicationIds: ReadonlySet<string>
): QueueTabBucket {
    switch (queueRowState(publications, duePublicationIds)) {
        case 'due':
        case 'failed':
        case 'ambiguous':
        case 'review_required':
            return 'attention'
        case 'planned':
            return 'planned'
        case 'draft':
            return 'draft'
        case 'published':
            return 'published'
        case 'cancelled':
            return 'cancelled'
        default:
            // Scheduled, due to no one yet, plus the short-lived states on the way there.
            return 'scheduled'
    }
}

/** The rows of a queue, one per post in By post and one per publication in By channel. */
export function queueRows(
    publications: readonly PublicationSummary[],
    view: 'posts' | 'queue'
): readonly (readonly PublicationSummary[])[] {
    return view === 'posts'
        ? groupQueuePublicationsByPost(publications).map(group => group.publications)
        : publications.map(publication => [publication])
}

/**
 * What each tab states, counted from the rows it lists.
 *
 * `all` is the active queue, so it is the sum of the tabs made from it: a cancelled row left the
 * active queue for its own tab, as the product states, and the composer's draft row is listed
 * with the drafts. The trash is a second list, not a state of this one, so it is counted on its
 * own and never rolled into All.
 */
export interface QueueTabCounts {
    readonly all: number
    readonly attention: number
    readonly cancelled: number
    readonly deleted: number
    readonly draft: number
    readonly planned: number
    readonly published: number
    readonly scheduled: number
}

export function queueTabCounts({
    composerDraftRows,
    duePublicationIds,
    publications,
    trashedRows,
    view,
}: {
    readonly composerDraftRows: number
    readonly duePublicationIds: ReadonlySet<string>
    readonly publications: readonly PublicationSummary[]
    readonly trashedRows: number
    readonly view: 'posts' | 'queue'
}): QueueTabCounts {
    const counts: Record<QueueTabBucket, number> = {
        attention: 0,
        cancelled: 0,
        draft: 0,
        planned: 0,
        published: 0,
        scheduled: 0,
    }
    for (const row of queueRows(publications, view)) {
        const bucket = queueRowBucket(row, duePublicationIds)
        counts[bucket] += 1
    }
    return {
        all:
            counts.attention +
            counts.draft +
            counts.planned +
            counts.published +
            counts.scheduled +
            composerDraftRows,
        attention: counts.attention,
        cancelled: counts.cancelled,
        deleted: trashedRows,
        draft: counts.draft + composerDraftRows,
        planned: counts.planned,
        published: counts.published,
        scheduled: counts.scheduled,
    }
}

/**
 * The publications a tab lists: the rows counted in that tab, so the number above the list and
 * the list itself can never disagree. `manual` is a filter over the same rows rather than a
 * state, and the trash is its own list.
 */
export function queueTabPublications(
    publications: readonly PublicationSummary[],
    duePublicationIds: ReadonlySet<string>,
    view: 'posts' | 'queue',
    filter: QueueFilter
): readonly PublicationSummary[] {
    if (filter === 'deleted') return []
    if (filter === 'manual') return filterQueuePublications(publications, duePublicationIds, filter)
    return queueRows(publications, view)
        .filter(row => {
            const bucket = queueRowBucket(row, duePublicationIds)
            return filter === 'all' ? bucket !== 'cancelled' : bucket === filter
        })
        .flat()
}

function queueEmptyDescription(filter: QueueFilter) {
    if (filter === 'attention') return m.queue_no_attention_description()
    if (filter === 'draft') return null
    if (filter === 'planned') return m.queue_no_planned_description()
    if (filter === 'scheduled') return m.queue_no_scheduled_description()
    if (filter === 'published') return m.queue_no_published_description()
    if (filter === 'cancelled') return m.queue_no_cancelled_description()
    if (filter === 'deleted') return null
    if (filter === 'manual') return m.queue_no_manual_description()
    return m.queue_no_publications_description()
}

function queueEmptyTitle(filter: QueueFilter) {
    if (filter === 'attention') return m.queue_no_attention_title()
    if (filter === 'draft') return m.queue_no_drafts_title()
    if (filter === 'planned') return m.queue_no_planned_title()
    if (filter === 'scheduled') return m.queue_no_scheduled_title()
    if (filter === 'published') return m.queue_no_published_title()
    if (filter === 'cancelled') return m.queue_no_cancelled_title()
    if (filter === 'deleted') return m.post_trash_empty_title()
    if (filter === 'manual') return m.queue_no_manual_title()
    return m.queue_no_publications()
}

function queueEmptyIllustration(filter: QueueFilter): EmptyStateIllustration {
    if (filter === 'scheduled') return 'event'
    if (filter === 'draft' || filter === 'manual' || filter === 'attention') return 'task'
    return 'data'
}

/**
 * The orders this tab offers. The default one names what it sorts by (QA1A-14): the agenda
 * reads in the order work happens, so it says "Scheduled time" instead of "Default order",
 * which told a person nothing about the dates they were reading.
 */
function queueSortOptions(filter: QueueFilter) {
    const updated = [
        { value: 'updated_desc' as const, label: m.queue_sort_updated_desc() },
        { value: 'updated_asc' as const, label: m.queue_sort_updated_asc() },
    ]
    const created = [
        { value: 'created_desc' as const, label: m.queue_sort_created_desc() },
        { value: 'created_asc' as const, label: m.queue_sort_created_asc() },
    ]

    if (filter === 'scheduled') {
        return [
            { value: 'queue' as const, label: m.queue_sort_scheduled_time() },
            { value: 'scheduled_asc' as const, label: m.queue_sort_scheduled_asc() },
            { value: 'scheduled_desc' as const, label: m.queue_sort_scheduled_desc() },
            ...updated,
        ]
    }
    if (filter === 'published') {
        return [
            { value: 'scheduled_desc' as const, label: m.queue_sort_scheduled_desc() },
            { value: 'scheduled_asc' as const, label: m.queue_sort_scheduled_asc() },
        ]
    }
    if (filter === 'draft' || filter === 'cancelled') return [...updated, ...created]
    return [
        { value: 'queue' as const, label: m.queue_sort_scheduled_time() },
        ...updated,
        ...created,
    ]
}
