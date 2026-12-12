import { createFileRoute, redirect } from '@tanstack/react-router'

/** The short address people type for settings: it opens the settings home. */
export const Route = createFileRoute('/settings')({
    beforeLoad: ({ location }) => {
        throw redirect({
            href: `/dashboard/settings${location.searchStr}${location.hash ? `#${location.hash}` : ''}`,
            replace: true,
        })
    },
})
