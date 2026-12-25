import type { Project } from '@postdot/client'

import { askName } from '../../lib/ask'
import type { Identity } from '../../lib/identity'
import { listWorkspaceClients, renameProject, setProjectClient } from '../../lib/project-settings'
import { queryKeys } from '../../lib/query-cache'
import { useApp } from '../../lib/state'
import { useCachedQuery } from '../../lib/use-query'
import { ProjectMark } from '../brand/ProjectMark'
import { SolarIcon } from '../Icon'
import { GroupedSection } from '../primitives/GroupedSection'
import { MenuRow } from '../primitives/MenuRow'
import { SettingsRow } from '../primitives/SettingsRow'
import { showToast } from '../Toast'
import { useIdentityImage } from '../use-identity-image'
import { Block } from './Block'
import { useProjectChange } from './use-project-change'
import { useProjectRole } from './use-project-role'

/** What the server says of a project and the shared client type leaves out. */
type IdentifiedProject = Project & Identity & { readonly clientId?: string | null }

/** How the project is recognized: its picture, its name, its website and whose it is. */
export function IdentityBlock() {
    const { say, theme, client, connection, projectId, projects, renewProjects } = useApp()
    const role = useProjectRole()
    const identity = useIdentityImage(renewProjects)
    const { busy, change } = useProjectChange()
    const project: IdentifiedProject | undefined = projects.find(({ id }) => id === projectId)
    const workspaceId = project?.workspaceId ?? null
    const clients = useCachedQuery(
        client === null || workspaceId === null ? null : queryKeys.workspaceClients(workspaceId),
        () => listWorkspaceClients(client!, workspaceId!)
    )
    if (client === null || project === undefined) return null

    const locked = busy || identity.busy || (role !== 'owner' && role !== 'editor')
    const target = { kind: 'project', projectId: project.id } as const
    const clientId = project.clientId ?? null
    const choices = clients.data ?? []
    const hasClients = choices.length > 0 || clientId !== null

    const rename = () =>
        askName(
            {
                title: say('nav_new_project'),
                value: project.name,
                maxLength: 200,
                yes: say('common_save'),
                no: say('common_cancel'),
            },
            name => {
                if (name === project.name) return
                void change(async () => {
                    await renameProject(client, project.id, name)
                    await renewProjects()
                })
            }
        )
    const assign = (next: string | null) => {
        if (next === clientId) return
        void change(async () => {
            await setProjectClient(client, project.id, next)
            await renewProjects()
            showToast(say('project_client_saved'))
        })
    }

    const rows = (
        <GroupedSection>
            <MenuRow
                icon={<ProjectMark project={project} server={connection} size={24} />}
                label={say('identity_change_image')}
                disabled={locked}
                groups={identity.imageGroups(target, project)}
            />
            <SettingsRow
                icon={<SolarIcon name="pen" color={theme.muted} size={22} />}
                label={say('nav_new_project')}
                value={project.name}
                disabled={busy}
                {...(locked ? {} : { onPress: rename })}
            />
            <SettingsRow
                icon={<SolarIcon name="link" color={theme.muted} size={22} />}
                label={say('identity_website')}
                value={(project.websiteUrl ?? '').replace(/^https?:\/\//iu, '').replace(/\/$/u, '')}
                disabled={busy}
                {...(locked ? {} : { onPress: () => identity.askWebsite(target, project) })}
            />
            {hasClients ? (
                <MenuRow
                    icon={<SolarIcon name="people" color={theme.muted} size={22} />}
                    label={say('nav_client_label')}
                    value={
                        choices.find(({ id }) => id === clientId)?.name ??
                        say('nav_no_client_label')
                    }
                    disabled={locked}
                    groups={[
                        [
                            {
                                id: 'none',
                                label: say('nav_no_client_label'),
                                selected: clientId === null,
                                onPress: () => assign(null),
                            },
                        ],
                        choices.map(({ id, name }) => ({
                            id,
                            label: name,
                            selected: id === clientId,
                            onPress: () => assign(id),
                        })),
                    ]}
                />
            ) : null}
        </GroupedSection>
    )
    return hasClients ? <Block note={say('project_client_description')}>{rows}</Block> : rows
}
