import { Redirect, useLocalSearchParams, useRouter } from 'expo-router'

import { useApp } from '../lib/state'
import { SourceDocumentScreen } from '../screens/SourceDocumentScreen'

export default function ProjectSourceDocumentRoute() {
    const router = useRouter()
    const { projectId, sourceId, documentId, offset, length } = useLocalSearchParams<{
        projectId: string
        sourceId: string
        documentId: string
        offset?: string
        length?: string
    }>()
    const project = useApp().projects.find(({ id }) => id === projectId)
    if (project === undefined) return <Redirect href="/connect" />
    const at = offset === undefined ? undefined : Number(offset)
    const keep = length === undefined ? undefined : Number(length)
    return (
        <SourceDocumentScreen
            project={project}
            sourceId={sourceId}
            documentId={documentId}
            {...(at !== undefined && Number.isFinite(at) ? { offset: at } : {})}
            {...(keep !== undefined && Number.isFinite(keep) ? { length: keep } : {})}
            onClose={() => router.back()}
        />
    )
}
