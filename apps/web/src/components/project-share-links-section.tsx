import { SettingsCard, SettingsSection } from '@/components/settings-layout'
import { ShareLinksForm } from '@/components/share-links-form'
import { useProjectDashboard } from '@/lib/dashboard-context'
import { useLanguage } from '@/lib/i18n'
import * as m from '@/paraglide/messages.js'

/**
 * The project's share links: a read-only calendar of its planned and scheduled
 * posts for somebody without an account. Editors manage them here; the section
 * stays hidden from roles the API would refuse anyway.
 */
export function ProjectShareLinksSection() {
    useLanguage()
    const { access, project, projectRole } = useProjectDashboard()
    const canManage = ['owner', 'editor'].includes(projectRole) && access.canWrite()
    if (!canManage) return null

    return (
        <SettingsSection
            id="project-share-links-title"
            info={m.share_links_description()}
            title={m.share_links_title()}>
            <SettingsCard className="px-4 py-3">
                <ShareLinksForm
                    scope={{ kind: 'project', projectId: project.id }}
                    timeZone={project.timeZone}
                />
            </SettingsCard>
        </SettingsSection>
    )
}
