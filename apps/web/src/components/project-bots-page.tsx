import { HowTheyWrite } from '@/components/methods/how-they-write'
import { ProjectSettingsTabs } from '@/components/project-settings-tabs'
import { SettingsPage } from '@/components/settings-layout'
import { ProjectSources } from '@/components/sources/project-sources'
import type { ServiceId } from '@/components/sources/service-parts'
import { useProjectDashboard } from '@/lib/dashboard-context'
import { useLanguage } from '@/lib/i18n'
import * as m from '@/paraglide/messages.js'

/**
 * What the Assistant and the bots of a project go by, in two questions: what they read, and how they
 * write. A source that is open takes the page.
 */
export function ProjectBotsPage({
    sourceId,
    service,
    refused,
    documentId,
    documentOffset,
    documentLength,
}: {
    readonly sourceId: string | undefined
    readonly service: ServiceId | undefined
    readonly refused: string | undefined
    readonly documentId: string | undefined
    readonly documentOffset: number | undefined
    readonly documentLength: number | undefined
}) {
    useLanguage()
    const { project } = useProjectDashboard()
    return (
        <SettingsPage
            tabs={<ProjectSettingsTabs active="bots" />}
            title={m.nav_project_configuration()}>
            <ProjectSources
                sourceId={sourceId}
                service={service}
                refused={refused}
                documentId={documentId}
                documentOffset={documentOffset}
                documentLength={documentLength}
            />
            {sourceId === undefined ? <HowTheyWrite key={project.id} /> : null}
        </SettingsPage>
    )
}
