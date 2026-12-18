import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from '@postdot/ui/components/select'
import { toast } from '@postdot/ui/components/toast'
import { UsersGroupTwoRoundedIcon } from '@solar-icons/react/linear/users-group-two-rounded'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useRouter } from '@tanstack/react-router'
import { useState } from 'react'

import {
    SettingsCard,
    SettingsErrorState,
    SettingsRow,
    SettingsSection,
} from '@/components/settings-layout'
import { api, formatApiError } from '@/lib/api'
import { useProjectDashboard } from '@/lib/dashboard-context'
import { useLanguage } from '@/lib/i18n'
import * as m from '@/paraglide/messages.js'

/**
 * The workspace client this project carries, when the workspace keeps clients.
 * A label only: it groups the project in the switcher and filters lists, and
 * never changes who can open the project. Hidden while the workspace has no
 * clients and the project carries none, like the header's category picker.
 */
export function ProjectClientSection() {
    useLanguage()
    const router = useRouter()
    const queryClient = useQueryClient()
    const { access, project, projectRole } = useProjectDashboard()
    const workspaceId = project.workspaceId
    const query = useQuery({
        queryKey: ['workspace-clients', workspaceId],
        enabled: workspaceId !== null,
        queryFn: () => api.listWorkspaceClients(workspaceId ?? ''),
    })
    const [pending, setPending] = useState(false)
    const [error, setError] = useState<string | null>(null)

    const clients = query.data?.clients ?? []
    if (workspaceId === null || (clients.length === 0 && project.clientId === null)) return null

    const canEdit = ['owner', 'editor'].includes(projectRole) && access.canWrite()

    async function change(value: string | null) {
        if (value === null) return
        const clientId = value === '__none__' ? null : value
        if (clientId === project.clientId || pending) return
        setPending(true)
        setError(null)
        try {
            await api.setProjectClient(project.id, clientId)
            toast.add({ title: m.project_client_saved(), type: 'success' })
            await Promise.all([
                queryClient.invalidateQueries({ queryKey: ['projects'] }),
                router.invalidate(),
            ])
        } catch (caught) {
            access.reportRefusal(caught)
            setError(formatApiError(caught))
        } finally {
            setPending(false)
        }
    }

    return (
        <SettingsSection
            id="project-client-title"
            info={m.project_client_description()}
            title={m.nav_client_label()}>
            <SettingsCard>
                <SettingsRow
                    control={
                        <Select
                            items={Object.fromEntries([
                                ['__none__', m.nav_no_client_label()],
                                ...clients.map(client => [client.id, client.name] as const),
                            ])}
                            value={project.clientId ?? '__none__'}
                            onValueChange={value => void change(value)}>
                            <SelectTrigger
                                aria-label={m.nav_client_label()}
                                className="w-52"
                                disabled={!canEdit || pending}
                                id="project-client">
                                <SelectValue placeholder={m.nav_no_client_label()} />
                            </SelectTrigger>
                            <SelectContent align="end">
                                <SelectItem value="__none__">{m.nav_no_client_label()}</SelectItem>
                                {clients.map(client => (
                                    <SelectItem key={client.id} value={client.id}>
                                        {client.name}
                                    </SelectItem>
                                ))}
                            </SelectContent>
                        </Select>
                    }
                    description={m.project_client_description()}
                    htmlFor="project-client"
                    icon={<UsersGroupTwoRoundedIcon />}
                    title={m.nav_client_label()}
                />
            </SettingsCard>
            {error ? <SettingsErrorState message={error} /> : null}
        </SettingsSection>
    )
}
