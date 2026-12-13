import { createFileRoute } from '@tanstack/react-router'

import { DocsRoot } from '@/components/docs-root'

export const Route = createFileRoute('/nl/docs')({ component: DocsRootNl })

function DocsRootNl() {
    return <DocsRoot lang="nl" />
}
