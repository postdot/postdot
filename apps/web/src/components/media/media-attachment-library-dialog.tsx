import { Alert, AlertAction, AlertDescription, AlertTitle } from '@postdot/ui/components/alert'
import { Button } from '@postdot/ui/components/button'
import {
    Dialog,
    DialogContent,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from '@postdot/ui/components/dialog'
import { UploadIcon } from '@solar-icons/react/linear/upload'
import type { RefObject } from 'react'

import { EmptyState } from '@/components/empty-state'
import {
    MediaAssetCollection,
    mediaAttachmentGridClass,
} from '@/components/media/media-asset-collection'
import {
    MediaLibraryToolbar,
    type MediaLibraryFeatureOptions,
} from '@/components/media/media-library-toolbar'
import type {
    MediaListDateFilter,
    MediaListFamilyFilter,
    MediaListSort,
    MediaReference,
} from '@/lib/api'
import type { MediaLibraryViewMode } from '@/lib/media-library-view'
import type { MediaSelection } from '@/lib/target-media'
import * as m from '@/paraglide/messages.js'

import { MediaLibrarySkeleton } from './media-library-skeleton'

export interface MediaAttachmentLibraryDialogProps {
    readonly open: boolean
    readonly onOpenChange: (open: boolean) => void
    readonly projectId: string
    readonly assets: readonly MediaReference[]
    readonly selectedAssetById: ReadonlyMap<string, MediaSelection>
    readonly loading: boolean
    readonly loadingMore: boolean
    readonly nextCursor: string | null
    readonly interactionDisabled: boolean
    readonly error: string | null
    readonly emptyDescription?: string
    readonly uploading: string | null
    readonly searchQuery: string
    readonly searchPending: boolean
    readonly mediaDateFilter: MediaListDateFilter
    readonly mediaFamilyFilter: MediaListFamilyFilter
    readonly mediaSort: MediaListSort
    readonly mediaViewMode: MediaLibraryViewMode
    readonly totalAssets: number
    readonly libraryFeatures?: MediaLibraryFeatureOptions
    readonly previewUrl?: (asset: MediaReference) => string | undefined
    readonly scrollRef: RefObject<HTMLDivElement | null>
    readonly loadMoreSentinelRef: RefObject<HTMLDivElement | null>
    readonly onUpload: () => void
    readonly onLoadMore: () => void | Promise<void>
    readonly onRetry?: () => void
    readonly onToggle: (asset: MediaReference) => void
    readonly onConfirm: () => void
    readonly onSearchQueryChange: (query: string) => void
    readonly onDateChange: (value: MediaListDateFilter) => void
    readonly onFamilyChange: (value: MediaListFamilyFilter) => void
    readonly onSortChange: (value: MediaListSort) => void
    readonly onViewModeChange: (value: MediaLibraryViewMode) => void
}

export function MediaAttachmentLibraryDialog({
    open,
    onOpenChange,
    projectId,
    assets,
    selectedAssetById,
    loading,
    loadingMore,
    nextCursor,
    interactionDisabled,
    error,
    emptyDescription,
    uploading,
    searchQuery,
    searchPending,
    mediaDateFilter,
    mediaFamilyFilter,
    mediaSort,
    mediaViewMode,
    totalAssets,
    scrollRef,
    loadMoreSentinelRef,
    libraryFeatures,
    previewUrl,
    onUpload,
    onLoadMore,
    onRetry,
    onToggle,
    onConfirm,
    onSearchQueryChange,
    onDateChange,
    onFamilyChange,
    onSortChange,
    onViewModeChange,
}: MediaAttachmentLibraryDialogProps) {
    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent
                size="form"
                data-media-library="true"
                data-media-picker-mode="attach"
                className="flex max-h-[min(44rem,calc(100dvh-2rem))] flex-col overflow-hidden">
                <DialogHeader>
                    <div className="flex items-start justify-between gap-4 pr-8">
                        <div className="min-w-0">
                            <DialogTitle>{m.media_title()}</DialogTitle>
                        </div>
                        <Button
                            type="button"
                            variant="secondary"
                            size="sm"
                            disabled={interactionDisabled}
                            onClick={onUpload}>
                            <UploadIcon aria-hidden="true" />
                            {uploading === null
                                ? m.media_upload_image()
                                : m.media_uploading({ filename: uploading })}
                        </Button>
                    </div>
                </DialogHeader>

                <MediaLibraryToolbar
                    assetCount={assets.length}
                    className="shrink-0"
                    interactionDisabled={interactionDisabled}
                    mediaDateFilter={mediaDateFilter}
                    mediaFamilyFilter={mediaFamilyFilter}
                    mediaSort={mediaSort}
                    mediaViewMode={mediaViewMode}
                    onDateChange={onDateChange}
                    onFamilyChange={onFamilyChange}
                    onSearchQueryChange={onSearchQueryChange}
                    onSortChange={onSortChange}
                    onViewModeChange={onViewModeChange}
                    projectId={`${projectId}-attachment`}
                    searchPending={searchPending}
                    searchQuery={searchQuery}
                    // P13: choosing an asset needs a search, not the library's own filters,
                    // sorting and view modes.
                    features={{ filters: false, viewModes: false, ...libraryFeatures }}
                    totalAssets={totalAssets}
                />

                {error !== null ? (
                    <Alert variant="destructive" className="rounded-md">
                        <AlertTitle>{m.media_action_failed()}</AlertTitle>
                        <AlertDescription>{error}</AlertDescription>
                        {onRetry !== undefined ? (
                            <AlertAction>
                                <Button
                                    type="button"
                                    size="sm"
                                    variant="outline"
                                    disabled={interactionDisabled}
                                    onClick={onRetry}>
                                    {m.common_retry()}
                                </Button>
                            </AlertAction>
                        ) : null}
                    </Alert>
                ) : null}

                <div
                    ref={scrollRef}
                    data-media-attachment-scroll="true"
                    className="-mr-5 min-h-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain p-1 pr-5">
                    {loading ? (
                        <MediaLibrarySkeleton viewMode="grid" />
                    ) : error === null && assets.length === 0 && nextCursor === null ? (
                        <EmptyState
                            action={
                                <Button
                                    type="button"
                                    variant="secondary"
                                    disabled={interactionDisabled}
                                    onClick={onUpload}>
                                    <UploadIcon aria-hidden="true" />
                                    {m.media_upload_image()}
                                </Button>
                            }
                            className="min-h-40 bg-surface-field px-4 py-5 shadow-none"
                            description={emptyDescription ?? null}
                            illustration="image"
                            illustrationClassName="w-28"
                            title={m.media_empty_title()}
                        />
                    ) : (
                        <>
                            {assets.length > 0 ? (
                                <MediaAssetCollection
                                    assets={assets}
                                    className={mediaAttachmentGridClass}
                                    interactionDisabled={interactionDisabled}
                                    // The picker keeps its own density whatever the library
                                    // page last chose: thumbnails to compare, not a page layout.
                                    layout="grid"
                                    onToggle={onToggle}
                                    projectId={projectId}
                                    selectable
                                    selectedAssetById={selectedAssetById}
                                    showActions={false}
                                    showAccessibilityText={false}
                                    viewMode="grid"
                                    previewUrl={previewUrl}
                                />
                            ) : null}
                            {nextCursor !== null ? (
                                <div ref={loadMoreSentinelRef} className="mt-4 flex justify-center">
                                    <Button
                                        type="button"
                                        className="shadow-none"
                                        variant="outline"
                                        disabled={interactionDisabled || loadingMore}
                                        data-media-load-more="true"
                                        onClick={() => void onLoadMore()}>
                                        {loadingMore ? m.media_loading_more() : m.media_load_more()}
                                    </Button>
                                </div>
                            ) : null}
                        </>
                    )}
                </div>

                <DialogFooter className="shrink-0">
                    <Button type="button" variant="secondary" onClick={onConfirm}>
                        {m.common_done()}
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    )
}
