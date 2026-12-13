import { createFileRoute } from '@tanstack/react-router'

import { DocsRoot } from '@/components/docs-root'

export const Route = createFileRoute('/pl/docs')({ component: DocsRootPl })

function DocsRootPl() {
    return <DocsRoot lang="pl" />
}
