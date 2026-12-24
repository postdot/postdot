import { createFileRoute } from '@tanstack/react-router'

import { MediaLibraryPage } from '@/components/media-library-page'

export const Route = createFileRoute('/dashboard/projects/$projectId/media')({
    validateSearch: (
        search: Record<string, unknown>
    ): { assetId?: string; designId?: string; view?: 'designs' } => ({
        assetId: typeof search.assetId === 'string' ? search.assetId : undefined,
        view: search.view === 'designs' ? 'designs' : undefined,
        designId: typeof search.designId === 'string' ? search.designId : undefined,
    }),
    component: MediaLibraryPage,
})
