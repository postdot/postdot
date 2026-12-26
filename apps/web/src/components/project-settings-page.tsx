import {
    canDownloadProjectArchive,
    canImportProjectArchive,
} from '@postdot/core/project-archive-rules'

import { IdentityImageSection } from '@/components/identity-image-section'
import { ProjectArchivesSection } from '@/components/project-archives-section'
import { ProjectClientSection } from '@/components/project-client-section'
import { ProjectFeedsSection } from '@/components/project-feeds-section'
import { ProjectGuidelinesSection } from '@/components/project-guidelines-section'
import { ProjectMarketingSection } from '@/components/project-marketing-section'
import { ProjectPostPolicySection } from '@/components/project-post-policy-section'
import { ProjectSettingsTabs } from '@/components/project-settings-tabs'
import { ProjectShareLinksSection } from '@/components/project-share-links-section'
import { ProjectTimeZoneSection } from '@/components/project-time-zone-section'
import { ProjectVideoRetentionSection } from '@/components/project-video-retention-section'
import { ProjectWebhooksSection } from '@/components/project-webhooks-section'
import { ResourceLifecycleSection } from '@/components/resource-lifecycle-section'
import { SettingsPage } from '@/components/settings-layout'
import { UnsavedChangesGroup } from '@/components/unsaved-changes-bar'
import { useDashboardGlobal, useProjectDashboard } from '@/lib/dashboard-context'
import { useLanguage } from '@/lib/i18n'
import * as m from '@/paraglide/messages.js'

/** Settings that act on the project itself; archive and deletion close the page (ADR-103 §4). */
export function ProjectSettingsPage() {
    useLanguage()
    const { project, projectRole, access } = useProjectDashboard()
    const global = useDashboardGlobal()
    // Import recreates a project in a workspace, so its row follows the
    // workspace role there (owner or administrator), not the project role.
    const importWorkspace =
        global.workspaces.find(workspace => workspace.id === project.workspaceId) ??
        (project.workspaceId === null
            ? global.workspaces.find(workspace => workspace.id === global.selectedWorkspaceId)
            : undefined)

    return (
        <SettingsPage
            tabs={<ProjectSettingsTabs active="settings" />}
            title={m.nav_project_configuration()}>
            <UnsavedChangesGroup message={m.common_unsaved_changes()}>
                {/* 1. Identity: image, website, client association */}
                <IdentityImageSection
                    key={project.id}
                    target={{ kind: 'project', id: project.id }}
                    resource={project}
                    disabled={!['owner', 'editor'].includes(projectRole) || !access.canWrite()}
                    onRefusal={access.reportRefusal}
                />
                <ProjectClientSection />

                {/* 2. Publishing: time zone, guidelines, approval policy */}
                <ProjectTimeZoneSection />
                <ProjectGuidelinesSection key={`guidelines:${project.id}`} />
                <ProjectPostPolicySection key={`policy:${project.id}`} projectId={project.id} />

                {/* 3. Optional tools: share links, marketing, feeds, webhooks */}
                <ProjectShareLinksSection />
                <ProjectMarketingSection />
                <ProjectFeedsSection key={`feeds:${project.id}`} />
                <ProjectWebhooksSection
                    projectId={project.id}
                    timeZone={project.timeZone}
                    canManage={projectRole === 'owner' && access.canWrite()}
                />

                {/* 4. Maintenance: media retention, export/import archive */}
                <ProjectVideoRetentionSection
                    key={`video-retention:${project.id}`}
                    projectId={project.id}
                    canManage={projectRole === 'owner' && access.canWrite()}
                />
                <ProjectArchivesSection
                    projectId={project.id}
                    workspaceId={project.workspaceId ?? importWorkspace?.id ?? null}
                    canExport={canDownloadProjectArchive(projectRole)}
                    canImport={canImportProjectArchive(importWorkspace?.role)}
                />

                {/* 5. Danger zone: archive and delete */}
                <ResourceLifecycleSection kind="project" id={project.id} />
            </UnsavedChangesGroup>
        </SettingsPage>
    )
}
