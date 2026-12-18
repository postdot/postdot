import { createFileRoute } from '@tanstack/react-router'

import { PublicError } from '@/components/public-error'
import { preloadLocale } from '@/lib/locale-data'
import { materialLinks } from '@/lib/material'

/** Prerendered to `404.html`, which the asset storage serves for unknown paths. */
export const Route = createFileRoute('/404')({
    loader: async () => {
        await preloadLocale('en')
    },
    head: () => ({ links: materialLinks }),
    component: () => <PublicError notFound />,
})
