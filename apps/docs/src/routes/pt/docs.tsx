import { createFileRoute } from '@tanstack/react-router'

import { DocsRoot } from '@/components/docs-root'

export const Route = createFileRoute('/pt/docs')({ component: DocsRootPt })

function DocsRootPt() {
    return <DocsRoot lang="pt" />
}
