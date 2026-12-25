import type { Project } from '@postdot/client'

import type { Identity } from '../../lib/identity'
import { listWorkspaceClients, renameProject, setProjectClient } from '../../lib/project-settings'
import { queryKeys } from '../../lib/query-cache'
import { useApp } from '../../lib/state'
import { useCachedQuery } from '../../lib/use-query'
import { SolarIcon } from '../Icon'
import { GroupedSection } from '../primitives/GroupedSection'
import { placePicture } from '../primitives/menu-types'
import { MenuRow } from '../primitives/MenuRow'
import { showToast } from '../Toast'
import { Block } from './Block'
import { useIdentityRows } from './use-identity-rows'
import { useProjectChange } from './use-project-change'
import { useProjectRole } from './use-project-role'

/** What the server says of a project and the shared client type leaves out. */
type IdentifiedProject = Project & Identity & { readonly clientId?: string | null }

/** How the project is recognized: its picture, its name, its website and whose it is. */
export function IdentityBlock() {
    const { say, theme, client, projectId, projects, renewProjects } = useApp()
    const role = useProjectRole()
    const identityRows = useIdentityRows(renewProjects)
    const { busy, change } = useProjectChange()
    const project: IdentifiedProject | undefined = projects.find(({ id }) => id === projectId)
    const workspaceId = project?.workspaceId ?? null
    const clients = useCachedQuery(
        client === null || workspaceId === null ? null : queryKeys.workspaceClients(workspaceId),
        () => listWorkspaceClients(client!, workspaceId!)
    )
    if (client === null || project === undefined) return null

    const locked = busy || (role !== 'owner' && role !== 'editor')
    const clientId = project.clientId ?? null
    const choices = clients.data ?? []
    const hasClients = choices.length > 0 || clientId !== null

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
            {identityRows({
                target: { kind: 'project', projectId: project.id },
                named: project,
                nameLabel: say('nav_new_project'),
                nameLength: 200,
                locked,
                onRename: name =>
                    void change(async () => {
                        await renameProject(client, project.id, name)
                        await renewProjects()
                    }),
            })}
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
                        choices.map(choice => ({
                            id: choice.id,
                            label: choice.name,
                            picture: placePicture(choice),
                            selected: choice.id === clientId,
                            onPress: () => assign(choice.id),
                        })),
                    ]}
                />
            ) : null}
        </GroupedSection>
    )
    return hasClients ? <Block note={say('project_client_description')}>{rows}</Block> : rows
}
