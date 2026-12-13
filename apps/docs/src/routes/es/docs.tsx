import { createFileRoute } from '@tanstack/react-router'

import { DocsRoot } from '@/components/docs-root'

export const Route = createFileRoute('/es/docs')({ component: DocsRootEs })

function DocsRootEs() {
    return <DocsRoot lang="es" />
}
