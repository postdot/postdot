import {
    defaultPermissions,
    permissionLevels,
    type PermissionChoice,
    type PermissionLevel,
} from '@postdot/core/assistant-permissions'
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from '@postdot/ui/components/select'
import { ToggleGroup, ToggleGroupItem } from '@postdot/ui/components/toggle-group'
import { useQuery } from '@tanstack/react-query'
import { getRouteApi, useNavigate } from '@tanstack/react-router'

import { EmptyState } from '@/components/empty-state'
import {
    SettingsCard,
    SettingsErrorState,
    SettingsLoadingState,
    SettingsPage,
    SettingsRow,
    SettingsSection,
    SettingsStatusLine,
} from '@/components/settings-layout'
import {
    assistantPermissions,
    familyLabels,
    levelWords,
    useChangePermissions,
} from '@/lib/assistant-permissions'
import { useDashboardGlobal } from '@/lib/dashboard-context'
import { formatProjectDate } from '@/lib/date-time'
import { useLanguage } from '@/lib/i18n'
import * as m from '@/paraglide/messages.js'

const route = getRouteApi('/dashboard/preferences/assistant-permissions')

const choiceLabels: Readonly<Record<PermissionChoice, () => string>> = {
    ask: m.permission_asks_label,
    alone: m.permission_alone_label,
}

/** What the person lets their Assistant do without asking, project by project. */
export function AssistantPermissionsPage() {
    useLanguage()
    const { projects } = useDashboardGlobal()
    const navigate = useNavigate()
    const { projectId } = route.useSearch()
    const project = projects.find(({ id }) => id === projectId) ?? projects[0]
    return (
        <SettingsPage
            title={m.nav_preferences_assistant_permissions()}
            action={
                project === undefined ? undefined : (
                    <Select
                        value={project.id}
                        onValueChange={next => {
                            if (next !== null)
                                void navigate({
                                    to: '/dashboard/preferences/assistant-permissions',
                                    search: previous => ({ ...previous, projectId: next }),
                                    replace: true,
                                })
                        }}>
                        <SelectTrigger aria-label={m.nav_project()} className="max-w-64">
                            <SelectValue>
                                <bdi className="truncate">{project.name}</bdi>
                            </SelectValue>
                        </SelectTrigger>
                        <SelectContent align="end">
                            {projects.map(({ id, name }) => (
                                <SelectItem key={id} value={id}>
                                    <bdi>{name}</bdi>
                                </SelectItem>
                            ))}
                        </SelectContent>
                    </Select>
                )
            }>
            {project === undefined ? (
                <EmptyState illustration="data" title={m.overview_no_projects()} />
            ) : (
                <ProjectPermissionLines
                    key={project.id}
                    projectId={project.id}
                    timeZone={project.timeZone}
                />
            )}
        </SettingsPage>
    )
}

function ProjectPermissionLines({
    projectId,
    timeZone,
}: {
    readonly projectId: string
    readonly timeZone: string
}) {
    const saved = useQuery(assistantPermissions(projectId))
    const change = useChangePermissions(projectId)
    if (saved.data === undefined)
        return saved.isError ? (
            <SettingsErrorState
                message={m.access_action_failed()}
                onRetry={() => void saved.refetch()}
                retryLabel={m.common_retry()}
            />
        ) : (
            <SettingsLoadingState label={m.common_loading()} />
        )
    const { level, families, inExtension } = saved.data
    const untouched = families.every(({ chosenAt }) => chosenAt === null)
    return (
        <>
            <div className="space-y-3">
                <ToggleGroup
                    aria-label={m.nav_preferences_assistant_permissions()}
                    className="w-full gap-0.5 rounded-lg bg-surface-raised p-1"
                    disabled={change.isPending}
                    value={level === null ? [] : [level]}
                    onValueChange={([next]) => {
                        if (next) change.mutate({ level: next as PermissionLevel })
                    }}>
                    {permissionLevels.map(value => (
                        <ToggleGroupItem
                            key={value}
                            value={value}
                            className="h-auto min-h-9 min-w-0 flex-1 rounded-md px-2 py-1 whitespace-normal">
                            {levelWords[value].label()}
                        </ToggleGroupItem>
                    ))}
                </ToggleGroup>
                <p className="px-1 text-sm text-muted-foreground" role="status">
                    {level === null ? m.permission_level_mixed_hint() : levelWords[level].hint()}
                </p>
                {inExtension && untouched ? (
                    <SettingsStatusLine>{m.permission_extension_hint()}</SettingsStatusLine>
                ) : null}
                {change.isError ? <SettingsErrorState message={m.access_action_failed()} /> : null}
                <SettingsCard>
                    {families.map(({ family, choice, chosenAt }) => (
                        <SettingsRow
                            key={family}
                            className="flex-nowrap [&>span]:min-w-0"
                            title={familyLabels[family]()}
                            description={
                                chosenAt !== null && choice !== defaultPermissions[family]
                                    ? m.permission_chosen_hint({
                                          date: formatProjectDate(chosenAt, timeZone),
                                      })
                                    : family === 'write'
                                      ? m.permission_write_hint()
                                      : undefined
                            }
                            control={
                                <Select
                                    value={choice}
                                    disabled={change.isPending}
                                    onValueChange={next => {
                                        if (next !== null && next !== choice)
                                            change.mutate({
                                                family,
                                                choice: next as PermissionChoice,
                                            })
                                    }}>
                                    <SelectTrigger
                                        aria-label={familyLabels[family]()}
                                        className="min-w-36 justify-between">
                                        <SelectValue>
                                            {(value: PermissionChoice) => choiceLabels[value]()}
                                        </SelectValue>
                                    </SelectTrigger>
                                    <SelectContent align="end">
                                        {(['ask', 'alone'] as const).map(value => (
                                            <SelectItem key={value} value={value}>
                                                {choiceLabels[value]()}
                                            </SelectItem>
                                        ))}
                                    </SelectContent>
                                </Select>
                            }
                        />
                    ))}
                </SettingsCard>
            </div>
            <SettingsSection id="permission-always" title={m.permission_always_title()}>
                <SettingsCard>
                    <SettingsRow title={m.permission_access_label()} />
                    <SettingsRow title={m.permission_share_label()} />
                </SettingsCard>
            </SettingsSection>
        </>
    )
}
