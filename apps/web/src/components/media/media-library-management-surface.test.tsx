import { expect, test } from 'bun:test'

import { renderToStaticMarkup } from 'react-dom/server'

import { LanguageProvider } from '@/lib/i18n'

import {
    MediaLibraryManagementSurface,
    type MediaLibraryManagementSurfaceProps,
} from './media-library-management-surface'

function props(error: string | null): MediaLibraryManagementSurfaceProps {
    return {
        projectId: 'project-1',
        assets: [],
        restorableAssetIds: new Set(),
        selectedAssetById: new Map(),
        loading: false,
        loadingMore: false,
        nextCursor: null,
        loadMoreSentinelRef: { current: null },
        interactionDisabled: false,
        error,
        bulkSelectionResolutionPending: false,
        bulkSelectedAssetIds: new Set(),
        bulkSelectedCount: 0,
        allVisibleBulkSelected: false,
        visibleReadyAssetCount: 0,
        searchQuery: '',
        searchPending: false,
        mediaDateFilter: 'all',
        mediaFamilyFilter: 'all',
        mediaSort: 'newest',
        mediaViewMode: 'grid',
        totalAssets: 0,
        trashCount: 0,
        retentionMs: 0,
        view: 'library',
        statusMessage: null,
        canManageLibrary: true,
        onLoadMore: () => {},
        onRetry: () => {},
        onSearchQueryChange: () => {},
        onDateChange: () => {},
        onFamilyChange: () => {},
        onSortChange: () => {},
        onViewModeChange: () => {},
        onOpenSelected: () => {},
        onOpenBulkDeletion: () => {},
        onClearBulkSelection: () => {},
        onAccessibilityTextChange: () => {},
        onViewChange: () => {},
        onToggleAsset: () => {},
    }
}

function render(error: string | null) {
    return renderToStaticMarkup(
        <LanguageProvider>
            <MediaLibraryManagementSurface {...props(error)} />
        </LanguageProvider>
    )
}

test('media load failure shows one error with retry and no empty state', () => {
    const html = render('Postdot hit an error on its side.')
    expect(html).toContain('Couldn’t update media')
    expect(html).toContain('Retry')
    expect(html).not.toContain('No media yet')
})

test('empty library without an error still shows the empty state', () => {
    const html = render(null)
    expect(html).toContain('No media yet')
    expect(html).not.toContain('Couldn’t update media')
})
