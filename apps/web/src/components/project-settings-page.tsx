import { IdentityImageSection } from '@/components/identity-image-section'
import { ProjectClientSection } from '@/components/project-client-section'
import { ProjectFeedsSection } from '@/components/project-feeds-section'
import { ProjectGuidelinesSection } from '@/components/project-guidelines-section'
import { ProjectMarketingSection } from '@/components/project-marketing-section'
import { ProjectPostPolicySection } from '@/components/project-post-policy-section'
import { ProjectShareLinksSection } from '@/components/project-share-links-section'
import { ProjectTimeZoneSection } from '@/components/project-time-zone-section'
import { ProjectVideoRetentionSection } from '@/components/project-video-retention-section'
import { ProjectWebhooksSection } from '@/components/project-webhooks-section'
import { ResourceLifecycleSection } from '@/components/resource-lifecycle-section'
import { SettingsPage } from '@/components/settings-layout'
import { UnsavedChangesGroup } from '@/components/unsaved-changes-bar'
import { useProjectDashboard } from '@/lib/dashboard-context'
import { useLanguage } from '@/lib/i18n'
import * as m from '@/paraglide/messages.js'

/** Settings that act on the project itself; archive and deletion close the page (ADR-103 §4). */
export function ProjectSettingsPage() {
    useLanguage()
    const { project, projectRole, access } = useProjectDashboard()

    return (
        <SettingsPage title={m.nav_project_configuration()}>
            <UnsavedChangesGroup message={m.common_unsaved_changes()}>
                <IdentityImageSection
                    key={project.id}
                    target={{ kind: 'project', id: project.id }}
                    resource={project}
                    disabled={!['owner', 'editor'].includes(projectRole) || !access.canWrite()}
                    onRefusal={access.reportRefusal}
                />
                <ProjectClientSection />
                <ProjectShareLinksSection />
                <ProjectMarketingSection />
                <ProjectFeedsSection key={`feeds:${project.id}`} />
                <ProjectTimeZoneSection />
                <ProjectGuidelinesSection key={`guidelines:${project.id}`} />
                <ProjectVideoRetentionSection
                    key={`video-retention:${project.id}`}
                    projectId={project.id}
                    canManage={projectRole === 'owner' && access.canWrite()}
                />
                <ProjectWebhooksSection
                    projectId={project.id}
                    timeZone={project.timeZone}
                    canManage={projectRole === 'owner' && access.canWrite()}
                />
                <ProjectPostPolicySection key={`policy:${project.id}`} projectId={project.id} />
                <ResourceLifecycleSection kind="project" id={project.id} />
            </UnsavedChangesGroup>
        </SettingsPage>
    )
}
