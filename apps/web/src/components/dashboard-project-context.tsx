import { foldSearchText } from '@postdot/core/settings-search'
import {
    Combobox,
    ComboboxCollection,
    ComboboxEmpty,
    ComboboxGroup,
    ComboboxGroupLabel,
    ComboboxInput,
    ComboboxItem,
    ComboboxItemIndicator,
    ComboboxLabel,
    ComboboxList,
    ComboboxPopup,
    ComboboxPortal,
    ComboboxPositioner,
    ComboboxTrigger,
    ComboboxValue,
} from '@postdot/ui/components/combobox'
import { Field, FieldLabel } from '@postdot/ui/components/field'
import { Kbd } from '@postdot/ui/components/kbd'
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from '@postdot/ui/components/select'
import { useSidebar } from '@postdot/ui/components/sidebar'
import { Tooltip, TooltipContent, TooltipTrigger } from '@postdot/ui/components/tooltip'
import { cn } from '@postdot/ui/lib/utils'
import { AddIcon } from '@solar-icons/react/linear/add'
import { CheckIcon } from '@solar-icons/react/linear/check'
import { MagnifierIcon } from '@solar-icons/react/linear/magnifier'
import { SettingsIcon } from '@solar-icons/react/linear/settings'
import { Widget2Icon } from '@solar-icons/react/linear/widget-2'
import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'

import { ResourceAvatar } from '@/components/identity-visuals'
import { ProjectCreationDialog } from '@/components/project-creation-dialog'
import { ResourceCreationDialog } from '@/components/resource-creation-dialog'
import { api, type Project, type ProjectCategory, type WorkspaceListItem } from '@/lib/api'
import { useDashboardGlobal } from '@/lib/dashboard-context'
import { detectDefaultProjectTimeZone } from '@/lib/date-time'
import { useLanguage } from '@/lib/i18n'
import * as m from '@/paraglide/messages.js'

interface ContextSelectorItem {
    readonly description?: string
    readonly icon: ReactNode
    readonly id: string
    readonly kind: 'resource' | 'none'
    readonly label: string
    /** The plain mark the header's breadcrumb shows instead of the list's coloured one. */
    readonly quietIcon?: ReactNode
    /** Group heading the item belongs to; typing it filters to the group's items. */
    readonly groupLabel?: string
}

interface ContextSelectorGroup {
    readonly label: string
    readonly items: readonly ContextSelectorItem[]
}

interface WorkspaceSectionProps {
    readonly currentIcon: ReactNode
    readonly currentLabel: string
    readonly items: readonly ContextSelectorItem[]
    readonly onCreateWorkspace?: () => void
    readonly onSelectWorkspace: (workspaceId: string) => void
    readonly selectedId: string | null
}

interface ContextSelectorProps {
    readonly ariaLabel: string
    readonly className?: string
    readonly createLabel?: string
    readonly emptyLabel: string
    readonly footerAction?: (close: () => void) => ReactNode
    readonly items: readonly ContextSelectorItem[]
    readonly onCreate?: () => void
    readonly onValueChange: (value: string | null) => void
    readonly placeholder: string
    readonly searchPlaceholder: string
    readonly value: string | null
    /**
     * `breadcrumb` is the header's project control: one quiet, content-sized trigger.
     * `panel` is the full-width trigger the phone drawer and settings sidebar use.
     */
    readonly layout?: 'breadcrumb' | 'panel'
    readonly segment?: 'workspace' | 'project'
    /**
     * Grouped presentation (the project picker's client groups). When set, the
     * list renders one quiet heading per group and typing a heading's text
     * filters to that group's items.
     */
    readonly groups?: readonly ContextSelectorGroup[]
    /**
     * The project picker's workspace section: the current workspace named once, with
     * "Switch workspace" opening the list. Only passed when there is more than one
     * workspace, so a single-workspace installation shows no workspace UI here.
     */
    readonly workspaceSection?: WorkspaceSectionProps
}

function ContextSelector({
    ariaLabel,
    className,
    createLabel,
    emptyLabel,
    footerAction,
    groups,
    items,
    onCreate,
    onValueChange,
    placeholder,
    searchPlaceholder,
    value,
    layout = 'panel',
    segment,
    workspaceSection,
}: ContextSelectorProps) {
    const [open, setOpen] = useState(false)
    const [workspacesExpanded, setWorkspacesExpanded] = useState(false)
    const { isMobile } = useSidebar()
    const flatItems = groups === undefined ? items : groups.flatMap(group => group.items)
    const selectedItem =
        (value === null
            ? flatItems.find(item => item.kind === 'none')
            : flatItems.find(item => item.id === value)) ?? null
    const breadcrumb = layout === 'breadcrumb'
    function closePopup() {
        setOpen(false)
        setWorkspacesExpanded(false)
    }
    const trigger = (
        <ComboboxTrigger
            aria-label={ariaLabel}
            aria-description={segment ? (selectedItem?.label ?? placeholder) : undefined}
            data-context-selector="true"
            data-context-kind={segment}
            className={cn(
                segment !== undefined && 'min-w-0',
                // The header shows only the current project: content-sized and quiet,
                // muted with no fill at rest and a subtle hover. Long names truncate
                // at the max width; the full name stays in the tooltip below.
                breadcrumb &&
                    segment === 'project' &&
                    'h-8 w-auto max-w-72 shrink gap-1.5 rounded-[3px] bg-transparent px-1.5 text-sm font-medium text-muted-foreground shadow-none hover:bg-surface-control hover:text-foreground data-popup-open:bg-surface-control data-popup-open:text-foreground',
                !breadcrumb && 'h-auto min-h-11 w-full py-2',
                className
            )}>
            <ComboboxValue placeholder={placeholder}>
                {(item: ContextSelectorItem | null) =>
                    item ? (
                        <ContextOptionContent
                            option={item}
                            hideDescription={breadcrumb}
                            quiet={breadcrumb}
                        />
                    ) : (
                        <span className="min-w-0 flex-1 truncate text-start text-muted-foreground">
                            {placeholder}
                        </span>
                    )
                }
            </ComboboxValue>
        </ComboboxTrigger>
    )

    return (
        <Combobox
            autoHighlight
            filter={
                groups === undefined
                    ? undefined
                    : (item, query) => {
                          const option = item as ContextSelectorItem
                          const needle = foldSearchText(query.trim())
                          return (
                              needle === '' ||
                              foldSearchText(option.label).includes(needle) ||
                              (option.groupLabel != null &&
                                  foldSearchText(option.groupLabel).includes(needle))
                          )
                      }
            }
            items={groups ?? items}
            itemToStringLabel={item => (item as ContextSelectorItem).label}
            onOpenChange={next => {
                setOpen(next)
                if (!next) setWorkspacesExpanded(false)
            }}
            onValueChange={item => {
                if (item === null) {
                    onValueChange(null)
                    return
                }
                onValueChange(item.kind === 'none' ? null : item.id)
            }}
            open={open}
            value={selectedItem}>
            <ComboboxLabel className="sr-only">{ariaLabel}</ComboboxLabel>
            {/* The full name rides in the shared tooltip: the header project
                control truncates long names at its max width. */}
            <Tooltip disabled={isMobile}>
                <TooltipTrigger render={trigger} />
                <TooltipContent>{selectedItem?.label ?? placeholder}</TooltipContent>
            </Tooltip>

            <ComboboxPortal>
                <ComboboxPositioner align="start" sideOffset={4}>
                    <ComboboxPopup className="min-w-80">
                        <div className="relative p-2 pb-1">
                            <MagnifierIcon
                                aria-hidden="true"
                                className="pointer-events-none absolute top-1/2 start-4 size-4 -translate-y-1/2 text-muted-foreground"
                            />
                            <ComboboxInput
                                aria-label={searchPlaceholder}
                                className="pe-12 ps-8"
                                placeholder={searchPlaceholder}
                            />
                            <Kbd className="absolute top-1/2 end-4 -translate-y-1/2">Esc</Kbd>
                        </div>
                        <ComboboxList className="pt-0">
                            {groups === undefined
                                ? (item: unknown, index: number) => {
                                      const option = item as ContextSelectorItem
                                      return (
                                          <ComboboxItem
                                              key={option.id}
                                              index={index}
                                              value={option}>
                                              <ContextOptionContent option={option} />
                                              <ComboboxItemIndicator />
                                          </ComboboxItem>
                                      )
                                  }
                                : (group: unknown, groupIndex: number) => {
                                      const resolved = group as ContextSelectorGroup
                                      return (
                                          <ComboboxGroup
                                              key={resolved.label || groupIndex}
                                              items={resolved.items}>
                                              {resolved.label !== '' ? (
                                                  <ComboboxGroupLabel>
                                                      {resolved.label}
                                                  </ComboboxGroupLabel>
                                              ) : null}
                                              <ComboboxCollection>
                                                  {(item: unknown, index: number) => {
                                                      const option = item as ContextSelectorItem
                                                      return (
                                                          <ComboboxItem
                                                              key={option.id}
                                                              index={index}
                                                              value={option}>
                                                              <ContextOptionContent
                                                                  option={option}
                                                              />
                                                              <ComboboxItemIndicator />
                                                          </ComboboxItem>
                                                      )
                                                  }}
                                              </ComboboxCollection>
                                          </ComboboxGroup>
                                      )
                                  }}
                        </ComboboxList>
                        <ComboboxEmpty>
                            <div className="px-3 py-6 text-center">{emptyLabel}</div>
                        </ComboboxEmpty>
                        {footerAction || (onCreate && createLabel) ? (
                            <div className="mt-1 space-y-0.5 p-1">
                                {footerAction?.(closePopup)}
                                {onCreate && createLabel ? (
                                    <button
                                        className="flex w-full items-center gap-2 rounded-md px-2 py-2 text-start text-sm font-medium outline-none transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:bg-accent focus-visible:text-accent-foreground"
                                        onClick={() => {
                                            closePopup()
                                            onCreate()
                                        }}
                                        type="button">
                                        <AddIcon aria-hidden="true" className="size-4 shrink-0" />
                                        {createLabel}
                                    </button>
                                ) : null}
                            </div>
                        ) : null}
                        {workspaceSection ? (
                            <div
                                className="mt-1 border-t border-border p-1"
                                data-picker-workspace="true">
                                <div className="flex items-center gap-2 px-2 py-2">
                                    {workspaceSection.currentIcon}
                                    <span className="min-w-0 flex-1 truncate text-start text-sm text-muted-foreground">
                                        {workspaceSection.currentLabel}
                                    </span>
                                    <button
                                        type="button"
                                        aria-expanded={workspacesExpanded}
                                        onClick={() => setWorkspacesExpanded(value => !value)}
                                        className="shrink-0 cursor-pointer rounded-md px-1.5 py-0.5 text-xs font-medium text-muted-foreground outline-none transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:ring-1 focus-visible:ring-ring">
                                        {m.nav_switch_workspace()}
                                    </button>
                                </div>
                                {workspacesExpanded ? (
                                    <div className="space-y-0.5 pb-1">
                                        {workspaceSection.items.map(item => (
                                            <button
                                                key={item.id}
                                                type="button"
                                                onClick={() => {
                                                    closePopup()
                                                    workspaceSection.onSelectWorkspace(item.id)
                                                }}
                                                className="flex w-full items-center gap-2 rounded-md px-2 py-2 text-start text-sm outline-none transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:bg-accent focus-visible:text-accent-foreground">
                                                {item.icon}
                                                <span className="min-w-0 flex-1">
                                                    <span
                                                        dir="auto"
                                                        className="block w-fit max-w-full truncate font-medium">
                                                        {item.label}
                                                    </span>
                                                    {item.description ? (
                                                        <span className="block truncate text-xs text-muted-foreground">
                                                            {item.description}
                                                        </span>
                                                    ) : null}
                                                </span>
                                                {item.id === workspaceSection.selectedId ? (
                                                    <CheckIcon
                                                        aria-hidden="true"
                                                        className="size-4 shrink-0"
                                                    />
                                                ) : null}
                                            </button>
                                        ))}
                                        {workspaceSection.onCreateWorkspace ? (
                                            <button
                                                type="button"
                                                onClick={() => {
                                                    closePopup()
                                                    workspaceSection.onCreateWorkspace?.()
                                                }}
                                                className="flex w-full items-center gap-2 rounded-md px-2 py-2 text-start text-sm font-medium outline-none transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:bg-accent focus-visible:text-accent-foreground">
                                                <AddIcon
                                                    aria-hidden="true"
                                                    className="size-4 shrink-0"
                                                />
                                                {m.nav_create_workspace()}
                                            </button>
                                        ) : null}
                                    </div>
                                ) : null}
                            </div>
                        ) : null}
                    </ComboboxPopup>
                </ComboboxPositioner>
            </ComboboxPortal>
        </Combobox>
    )
}

function ContextOptionContent({
    option,
    hideDescription = false,
    quiet = false,
}: {
    readonly option: ContextSelectorItem
    readonly hideDescription?: boolean
    readonly quiet?: boolean
}) {
    return (
        <>
            {quiet ? (option.quietIcon ?? option.icon) : option.icon}
            <span className="min-w-0 flex-1 text-start">
                <span
                    dir="auto"
                    className={cn('block w-fit max-w-full truncate', !quiet && 'font-medium')}>
                    {option.label}
                </span>
                {option.description && !hideDescription ? (
                    <span className="block truncate text-xs text-muted-foreground">
                        {option.description}
                    </span>
                ) : null}
            </span>
        </>
    )
}

function EmptyContextIcon() {
    return (
        <span
            data-context-empty-icon="true"
            className="inline-flex size-6 shrink-0 items-center justify-center rounded-md bg-surface-inset text-muted-foreground">
            <Widget2Icon aria-hidden="true" className="size-4" />
        </span>
    )
}

interface DashboardProjectContextProps {
    readonly canCreateWorkspace: boolean
    readonly categories: readonly ProjectCategory[]
    readonly onCreateProject: (event: FormEvent<HTMLFormElement>) => void
    readonly onCreateWorkspace: (event: FormEvent<HTMLFormElement>) => void
    readonly onProjectChange: (projectId: string | null) => void
    readonly onProjectNameChange: (value: string) => void
    readonly onProjectTimeZoneChange: (value: string) => void
    readonly onWorkspaceChange: (workspaceId: string) => void
    readonly onWorkspaceNameChange: (value: string) => void
    readonly pending: boolean
    readonly projectName: string
    readonly projectTimeZone: string
    readonly projects: readonly Project[]
    readonly selectedProjectId: string | null
    readonly selectedWorkspaceId: string | null
    readonly workspaceName: string
    readonly workspaces: readonly WorkspaceListItem[]
}

export function DashboardProjectContext({
    canCreateWorkspace,
    categories,
    onCreateProject,
    onCreateWorkspace,
    onProjectChange,
    onProjectNameChange,
    onProjectTimeZoneChange,
    onWorkspaceChange,
    onWorkspaceNameChange,
    pending,
    projectName,
    projectTimeZone,
    projects,
    selectedProjectId,
    selectedWorkspaceId,
    workspaceName,
    workspaces,
}: DashboardProjectContextProps) {
    useLanguage()
    const [createProjectOpen, setCreateProjectOpen] = useState(false)
    const [createWorkspaceOpen, setCreateWorkspaceOpen] = useState(false)
    const previousSelectedProjectId = useRef(selectedProjectId)
    const previousSelectedWorkspaceId = useRef(selectedWorkspaceId)
    // With no project chosen the header's subject is the workspace itself, and the
    // all-projects home is that scope (audit: a negative state is not a scope name).
    const workspaceScope = m.nav_all_projects()
    const workspaceProjects =
        selectedWorkspaceId === null
            ? projects
            : projects.filter(project => project.workspaceId === selectedWorkspaceId)
    const selectedProject =
        workspaceProjects.find(project => project.id === selectedProjectId) ?? null
    const selectedWorkspace =
        workspaces.find(workspace => workspace.id === selectedWorkspaceId) ?? null
    const workspaceOptions = workspaces.map<ContextSelectorItem>(workspace => ({
        description: workspaceRoleLabel(workspace.role),
        icon: (
            <ResourceAvatar
                imageUrl={workspace.imageUrl}
                kind="workspace"
                name={workspace.name}
                seed={workspace.id}
            />
        ),
        id: workspace.id,
        kind: 'resource',
        label: workspace.name,
        quietIcon: (
            <ResourceAvatar
                imageUrl={workspace.imageUrl}
                kind="workspace"
                name={workspace.name}
                seed={workspace.id}
                tone="quiet"
            />
        ),
    }))
    const clientsQuery = useQuery({
        queryKey: ['workspace-clients', selectedWorkspaceId],
        enabled: selectedWorkspaceId !== null,
        queryFn: () => api.listWorkspaceClients(selectedWorkspaceId ?? ''),
    })
    const workspaceClients = clientsQuery.data?.clients ?? []
    const clientNameById = new Map(workspaceClients.map(client => [client.id, client.name]))
    const projectOptions = workspaceProjects.map<ContextSelectorItem>(project => ({
        groupLabel:
            project.clientId === null
                ? m.nav_no_client_label()
                : (clientNameById.get(project.clientId) ?? m.nav_no_client_label()),
        description: categories.find(category => category.id === project.primaryCategoryId)?.name,
        icon: (
            <ResourceAvatar
                imageUrl={project.imageUrl}
                kind="project"
                name={project.name}
                seed={project.id}
            />
        ),
        id: project.id,
        kind: 'resource',
        label: project.name,
        quietIcon: (
            <ResourceAvatar
                imageUrl={project.imageUrl}
                kind="project"
                name={project.name}
                seed={project.id}
                tone="quiet"
            />
        ),
    }))
    const workspaceScopeOption: ContextSelectorItem = {
        icon: <EmptyContextIcon />,
        id: '__none__',
        kind: 'none',
        label: workspaceScope,
    }
    // With clients in the workspace, the picker groups projects under their
    // client (and the unassigned ones under "No client"); without any client
    // it stays the flat list it has always been.
    const optionsByClientId = new Map<string | null, ContextSelectorItem[]>()
    for (const [index, project] of workspaceProjects.entries()) {
        const option = projectOptions[index]
        if (option === undefined) continue
        const bucket = optionsByClientId.get(project.clientId) ?? []
        bucket.push(option)
        optionsByClientId.set(project.clientId, bucket)
    }
    const projectGroups: ContextSelectorGroup[] | undefined =
        workspaceClients.length === 0
            ? undefined
            : [
                  { label: '', items: [workspaceScopeOption] },
                  ...workspaceClients.flatMap(client => {
                      const owned = optionsByClientId.get(client.id) ?? []
                      return owned.length === 0 ? [] : [{ label: client.name, items: owned }]
                  }),
                  {
                      label: m.nav_no_client_label(),
                      items: optionsByClientId.get(null) ?? [],
                  },
              ].filter(group => group.items.length > 0)

    function handleProjectChange(projectId: string | null) {
        setCreateProjectOpen(false)
        onProjectChange(projectId)
    }

    function handleCreateProjectDialogChange(open: boolean) {
        setCreateProjectOpen(open)
        if (!open) {
            onProjectNameChange('')
            onProjectTimeZoneChange(detectDefaultProjectTimeZone())
        }
    }

    function handleCreateWorkspaceDialogChange(open: boolean) {
        setCreateWorkspaceOpen(open)
        if (!open) onWorkspaceNameChange('')
    }

    useEffect(() => {
        if (previousSelectedProjectId.current !== selectedProjectId) {
            setCreateProjectOpen(false)
        }
        previousSelectedProjectId.current = selectedProjectId
    }, [selectedProjectId])

    // Creating a workspace switches straight into it; the dialog that
    // asked for its name is done and closes with the switch
    // (onboarding-20), like the project dialog above.
    useEffect(() => {
        if (previousSelectedWorkspaceId.current !== selectedWorkspaceId) {
            setCreateWorkspaceOpen(false)
        }
        previousSelectedWorkspaceId.current = selectedWorkspaceId
    }, [selectedWorkspaceId])

    return (
        <div className="flex min-w-0 items-center gap-1.5" data-header-context="true">
            {/* The header shows only the current project, sized to its content. The
                workspace left the bar with #430's breadcrumb: switching lives in the
                project picker below, the settings sidebar and the phone drawer. */}
            <div className="flex min-w-0 items-center">
                <ResourceCreationDialog
                    id="new-workspace"
                    label={m.nav_new_workspace()}
                    maxLength={80}
                    onOpenChange={handleCreateWorkspaceDialogChange}
                    onSubmit={onCreateWorkspace}
                    onValueChange={onWorkspaceNameChange}
                    open={createWorkspaceOpen}
                    pending={pending}
                    placeholder={m.nav_workspace_name()}
                    submitLabel={m.nav_add_workspace()}
                    title={m.nav_create_workspace()}
                    value={workspaceName}
                />

                <ContextSelector
                    ariaLabel={m.nav_select_project()}
                    createLabel={m.nav_create_project()}
                    emptyLabel={m.nav_no_matching_projects()}
                    footerAction={close =>
                        selectedProject === null ? null : (
                            <Link
                                onClick={close}
                                className="flex w-full items-center gap-2 rounded-md px-2 py-2 text-start text-sm font-medium outline-none transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:bg-accent focus-visible:text-accent-foreground"
                                params={{ projectId: selectedProject.id }}
                                search={{}}
                                to="/dashboard/projects/$projectId/settings">
                                <SettingsIcon aria-hidden="true" className="size-4 shrink-0" />
                                {m.nav_project_configuration()}
                            </Link>
                        )
                    }
                    groups={projectGroups}
                    items={[workspaceScopeOption, ...projectOptions]}
                    layout="breadcrumb"
                    onCreate={() => setCreateProjectOpen(true)}
                    onValueChange={value => handleProjectChange(value)}
                    placeholder={workspaceScope}
                    searchPlaceholder={m.nav_search_project()}
                    segment="project"
                    value={selectedProjectId}
                    workspaceSection={
                        workspaces.length > 1
                            ? {
                                  currentIcon: selectedWorkspace ? (
                                      <ResourceAvatar
                                          imageUrl={selectedWorkspace.imageUrl}
                                          kind="workspace"
                                          name={selectedWorkspace.name}
                                          seed={selectedWorkspace.id}
                                      />
                                  ) : null,
                                  currentLabel: selectedWorkspace?.name ?? m.nav_select_workspace(),
                                  items: workspaceOptions,
                                  onCreateWorkspace: canCreateWorkspace
                                      ? () => setCreateWorkspaceOpen(true)
                                      : undefined,
                                  onSelectWorkspace: workspaceId => onWorkspaceChange(workspaceId),
                                  selectedId: selectedWorkspaceId,
                              }
                            : undefined
                    }
                />
            </div>

            <ProjectCreationDialog
                id="new-project"
                name={projectName}
                onNameChange={onProjectNameChange}
                onOpenChange={handleCreateProjectDialogChange}
                onSubmit={onCreateProject}
                onTimeZoneChange={onProjectTimeZoneChange}
                open={createProjectOpen}
                pending={pending}
                timeZone={projectTimeZone}
            />
        </div>
    )
}

export function DashboardProjectCategory({
    categories,
    onProjectCategoryChange,
    pending,
    selectedProject,
}: {
    readonly categories: readonly ProjectCategory[]
    readonly onProjectCategoryChange: (projectId: string, categoryId: string | null) => void
    readonly pending: boolean
    readonly selectedProject: Project | null
}) {
    useLanguage()
    if (selectedProject === null || categories.length === 0) return null
    const selectedCategory = categories.find(
        category => category.id === selectedProject.primaryCategoryId
    )
    const categoryOptions = categories.filter(
        category => category.state === 'active' || category.id === selectedCategory?.id
    )

    return (
        <Field className="min-w-0 gap-1.5">
            <FieldLabel className="text-xs font-medium text-muted-foreground">
                {m.nav_category()}
            </FieldLabel>
            <Select
                items={Object.fromEntries([
                    ['__none__', m.nav_no_category()],
                    ...categoryOptions.map(category => [category.id, category.name]),
                ])}
                value={selectedProject.primaryCategoryId ?? '__none__'}
                onValueChange={value =>
                    onProjectCategoryChange(selectedProject.id, value === '__none__' ? null : value)
                }>
                <SelectTrigger
                    aria-label={m.nav_category()}
                    className="h-8 w-full border-0 bg-sidebar-accent/25 px-2.5 text-xs shadow-none hover:bg-sidebar-accent focus-visible:ring-2"
                    disabled={pending}>
                    <SelectValue placeholder={m.nav_no_category()} />
                </SelectTrigger>
                <SelectContent align="start">
                    <SelectItem value="__none__">{m.nav_no_category()}</SelectItem>
                    {categoryOptions.map(category => (
                        <SelectItem
                            key={category.id}
                            disabled={category.state === 'archived'}
                            value={category.id}>
                            {category.name}
                            {category.state === 'archived' ? ` (${m.common_archived()})` : ''}
                        </SelectItem>
                    ))}
                </SelectContent>
            </Select>
        </Field>
    )
}

function workspaceRoleLabel(role: WorkspaceListItem['role']) {
    if (role === 'owner') return m.nav_workspace_role_owner()
    if (role === 'admin') return m.nav_workspace_role_admin()
    return m.nav_workspace_role_member()
}

/**
 * The workspace switcher at full width, for the phone drawer and the settings
 * sidebar's settings state. With exactly one workspace there is nothing to switch:
 * the drawer variant renders nothing, and the settings variant names the current
 * workspace once beside the only action that matters there, creating a second one.
 */
export function DashboardWorkspaceSelector({
    className,
    variant = 'drawer',
}: {
    readonly className?: string
    readonly variant?: 'drawer' | 'settings'
}) {
    useLanguage()
    const global = useDashboardGlobal()
    const [createOpen, setCreateOpen] = useState(false)
    const previousSelectedWorkspaceId = useRef(global.selectedWorkspaceId)
    const options = global.workspaces.map<ContextSelectorItem>(workspace => ({
        description: workspaceRoleLabel(workspace.role),
        icon: (
            <ResourceAvatar
                imageUrl={workspace.imageUrl}
                kind="workspace"
                name={workspace.name}
                seed={workspace.id}
            />
        ),
        id: workspace.id,
        kind: 'resource',
        label: workspace.name,
    }))

    // Creating a workspace switches straight into it, so the dialog in the drawer
    // closes with the switch like the picker's does (onboarding-20).
    useEffect(() => {
        if (previousSelectedWorkspaceId.current !== global.selectedWorkspaceId) {
            setCreateOpen(false)
        }
        previousSelectedWorkspaceId.current = global.selectedWorkspaceId
    }, [global.selectedWorkspaceId])

    const createDialog = (
        <ResourceCreationDialog
            id="drawer-new-workspace"
            label={m.nav_new_workspace()}
            maxLength={80}
            onOpenChange={open => {
                setCreateOpen(open)
                if (!open) global.onWorkspaceNameChange('')
            }}
            onSubmit={global.onCreateWorkspace}
            onValueChange={global.onWorkspaceNameChange}
            open={createOpen}
            pending={global.pending}
            placeholder={m.nav_workspace_name()}
            submitLabel={m.nav_add_workspace()}
            title={m.nav_create_workspace()}
            value={global.workspaceName}
        />
    )

    if (global.workspaces.length <= 1) {
        if (variant === 'drawer') return null
        const only = global.workspaces[0]
        return (
            <div className={cn('min-w-0 space-y-1.5', className)} data-workspace-switcher="true">
                <p className="px-2 text-xs font-medium text-muted-foreground">
                    {m.nav_workspace()}
                </p>
                {only ? (
                    <div className="flex items-center gap-2 px-2 py-1.5">
                        <ResourceAvatar
                            imageUrl={only.imageUrl}
                            kind="workspace"
                            name={only.name}
                            seed={only.id}
                        />
                        <span className="min-w-0 flex-1 truncate text-start text-sm text-muted-foreground">
                            {only.name}
                        </span>
                    </div>
                ) : null}
                {global.canCreateWorkspace ? (
                    <button
                        type="button"
                        onClick={() => setCreateOpen(true)}
                        className="flex w-full items-center gap-2 rounded-md px-2 py-2 text-start text-sm font-medium outline-none transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:bg-accent focus-visible:text-accent-foreground">
                        <AddIcon aria-hidden="true" className="size-4 shrink-0" />
                        {m.nav_create_workspace()}
                    </button>
                ) : null}
                {createDialog}
            </div>
        )
    }

    return (
        <div
            className={cn('min-w-0 space-y-1.5', className)}
            data-workspace-switcher="true"
            data-drawer-workspace={variant === 'drawer' ? 'true' : undefined}>
            <p className="px-2 text-xs font-medium text-muted-foreground">{m.nav_workspace()}</p>
            <ContextSelector
                ariaLabel={m.nav_select_workspace()}
                createLabel={m.nav_create_workspace()}
                emptyLabel={m.nav_no_matching_workspaces()}
                items={options}
                onCreate={global.canCreateWorkspace ? () => setCreateOpen(true) : undefined}
                onValueChange={value => {
                    if (value !== null) global.onWorkspaceChange(value)
                }}
                placeholder={m.nav_select_workspace()}
                searchPlaceholder={m.nav_search_workspace()}
                segment="workspace"
                value={global.selectedWorkspaceId}
            />
            {createDialog}
        </div>
    )
}
