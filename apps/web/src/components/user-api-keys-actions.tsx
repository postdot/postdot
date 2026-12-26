import { Checkbox } from '@postdot/ui/components/checkbox'
import type { Dispatch, SetStateAction } from 'react'

import type { UserApiKeyCapability } from '@/lib/api'
import * as m from '@/paraglide/messages.js'

export type KeyScope = 'all' | 'selected'
export type ActionScope = 'all' | 'selected'

const projectCapabilities: readonly UserApiKeyCapability[] = [
    'project:read',
    'project:manage',
    'project:access_manage',
    'project:permanently_delete',
    'publication:manage',
    'publication:approve',
    'publication:dispatch',
    'publication:record',
    'publication:delete',
    'publication:permanently_delete',
    'publication:remove_remote',
    'channel:manage',
    'channel:share',
    'media:manage',
    'media:permanently_delete',
    'analytics:refresh',
    'webhook:manage',
    'conversation:read',
    'conversation:write',
    'conversation:manage',
    'conversation:approve',
    'memory:read',
    'memory:write',
    'notifications:read',
    'notifications:write',
    'guidelines:read',
    'guidelines:write',
    'browser:read',
    'browser:write',
    'browser:manage',
    'browser:lend',
    'automation:read',
    'automation:write',
]

const adminCapabilities: readonly UserApiKeyCapability[] = [
    'workspace:manage',
    'api_key:manage',
    'instance:admin',
]

export const editableCapabilities: readonly UserApiKeyCapability[] = [
    ...projectCapabilities,
    ...adminCapabilities,
]

export function capabilityLabel(capability: UserApiKeyCapability) {
    switch (capability) {
        case 'project:manage':
            return m.lifecycle_api_manage()
        case 'project:permanently_delete':
            return m.lifecycle_api_delete()
        case 'project:read':
            return m.api_keys_action_read_project()
        case 'project:access_manage':
            return m.api_keys_action_manage_project_access()
        case 'publication:manage':
            return m.api_keys_action_manage_publications()
        case 'publication:approve':
            return m.api_keys_action_approve_publications()
        case 'publication:dispatch':
            return m.api_keys_action_dispatch_publications()
        case 'publication:record':
            return m.api_keys_action_record_publications()
        case 'publication:delete':
            return m.api_keys_action_delete_posts()
        case 'publication:permanently_delete':
            return m.api_keys_action_permanently_delete_posts()
        case 'publication:remove_remote':
            return m.api_keys_action_remove_remote_publications()
        case 'channel:manage':
            return m.api_keys_action_manage_channels()
        case 'channel:share':
            return m.api_keys_action_share_channels()
        case 'media:manage':
            return m.api_keys_action_manage_media()
        case 'analytics:refresh':
            return m.api_keys_action_refresh_analytics()
        case 'media:permanently_delete':
            return m.api_keys_action_delete_media()
        case 'webhook:manage':
            return m.api_keys_action_manage_webhooks()
        case 'workspace:manage':
            return m.api_keys_action_manage_workspaces()
        case 'api_key:manage':
            return m.api_keys_action_manage_api_keys()
        case 'instance:admin':
            return m.api_keys_action_administer_instance()
        case 'guidelines:read':
            return m.guideline_cap_read()
        case 'guidelines:write':
            return m.guideline_cap_write()
        case 'browser:read':
            return m.api_keys_action_read_browser()
        case 'browser:write':
            return m.api_keys_action_write_browser()
        case 'browser:lend':
            return m.api_keys_action_lend_tab()
        case 'browser:manage':
            return m.api_keys_action_manage_browser()
        case 'conversation:read':
            return m.api_keys_action_read_conversations()
        case 'conversation:write':
            return m.shared_key_write()
        case 'conversation:manage':
            return m.shared_key_manage()
        case 'conversation:approve':
            return m.shared_key_approve()
        case 'memory:read':
            return m.api_keys_action_read_memory()
        case 'memory:write':
            return m.api_keys_action_write_memory()
        case 'notifications:read':
            return m.api_keys_action_read_notifications_title()
        case 'notifications:write':
            return m.api_keys_action_write_notifications_title()
        case 'automation:read':
            return m.api_keys_action_read_automations_label()
        case 'automation:write':
            return m.api_keys_action_write_automations_label()
    }
}

export function ApiKeyActionAccessFieldset({
    isInstanceAdmin,
    name,
    projectScope,
    scope,
    selectedCapabilities,
    onScopeChange,
    onCapabilitiesChange,
}: {
    readonly isInstanceAdmin: boolean
    readonly name: string
    readonly projectScope: KeyScope
    readonly scope: ActionScope
    readonly selectedCapabilities: readonly UserApiKeyCapability[]
    readonly onScopeChange: (scope: ActionScope) => void
    readonly onCapabilitiesChange: Dispatch<SetStateAction<UserApiKeyCapability[]>>
}) {
    const showAllProjectsNotice =
        scope === 'selected' &&
        projectScope === 'selected' &&
        (selectedCapabilities.includes('workspace:manage') ||
            selectedCapabilities.includes('instance:admin') ||
            selectedCapabilities.includes('conversation:read') ||
            selectedCapabilities.includes('conversation:write') ||
            selectedCapabilities.includes('conversation:manage') ||
            selectedCapabilities.includes('conversation:approve'))
    const showAntiEscalationNotice =
        scope === 'all' || selectedCapabilities.includes('api_key:manage')

    function renderCapabilityRow(capability: UserApiKeyCapability) {
        const checked = selectedCapabilities.includes(capability)
        const disabled = capability === 'instance:admin' && !isInstanceAdmin && !checked
        return (
            <label
                className={`flex items-center gap-3 rounded-md px-3 py-2 text-sm transition-colors focus-within:ring-3 focus-within:ring-ring/50 ${disabled ? 'cursor-not-allowed opacity-60' : 'cursor-pointer hover:bg-muted'}`}
                key={capability}>
                <Checkbox
                    checked={checked}
                    className="shrink-0"
                    disabled={disabled}
                    onCheckedChange={() =>
                        onCapabilitiesChange(current =>
                            current.includes(capability)
                                ? current.filter(item => item !== capability)
                                : [...current, capability]
                        )
                    }
                    value={capability}
                />
                <span className="min-w-0 flex-1">
                    {capabilityLabel(capability)}
                    {capability === 'instance:admin' && !isInstanceAdmin ? (
                        <span className="block text-xs text-muted-foreground">
                            {m.api_keys_admin_role_required()}
                        </span>
                    ) : null}
                </span>
            </label>
        )
    }

    return (
        <fieldset className="grid gap-2">
            <legend className="text-sm font-medium">{m.api_keys_action_access()}</legend>
            <label
                className={`flex cursor-pointer items-center gap-3 rounded-md px-3 py-2.5 text-sm transition-colors focus-within:ring-3 focus-within:ring-ring/50 ${scope === 'all' ? 'bg-secondary' : 'bg-surface-control hover:bg-muted'}`}>
                <input
                    checked={scope === 'all'}
                    className="size-4 accent-primary"
                    name={`user-api-key-actions-${name}`}
                    onChange={() => onScopeChange('all')}
                    type="radio"
                    value="all"
                />
                <span className="min-w-0 truncate font-medium">
                    {m.api_keys_action_access_all()}
                </span>
            </label>
            <label
                className={`flex cursor-pointer items-center gap-3 rounded-md px-3 py-2.5 text-sm transition-colors focus-within:ring-3 focus-within:ring-ring/50 ${scope === 'selected' ? 'bg-secondary' : 'bg-surface-control hover:bg-muted'}`}>
                <input
                    checked={scope === 'selected'}
                    className="size-4 accent-primary"
                    name={`user-api-key-actions-${name}`}
                    onChange={() => onScopeChange('selected')}
                    type="radio"
                    value="selected"
                />
                <span className="min-w-0 truncate font-medium">
                    {m.api_keys_action_access_selected()}
                </span>
            </label>
            {scope === 'selected' ? (
                // No inner scroll cap (settings-12): the dialog body is the one
                // scroll region, so no row ends half-clipped inside a nested box.
                <div className="grid gap-2 rounded-md bg-surface-inset/45 p-2">
                    <div className="grid gap-1">
                        <p className="px-2 pt-1 text-xs font-medium text-muted-foreground">
                            {m.api_keys_actions_project_group()}
                        </p>
                        {projectCapabilities.map(renderCapabilityRow)}
                    </div>
                    <div className="grid gap-1 border-t border-border/40 pt-2">
                        <p className="px-2 text-xs font-medium text-muted-foreground">
                            {m.api_keys_actions_admin_group()}
                        </p>
                        {adminCapabilities.map(renderCapabilityRow)}
                    </div>
                </div>
            ) : null}
            {showAllProjectsNotice ? (
                <p className="text-xs text-muted-foreground" role="note">
                    {m.api_keys_all_projects_required_notice()}
                </p>
            ) : null}
            {showAntiEscalationNotice ? (
                <p className="text-xs text-muted-foreground" role="note">
                    {m.api_keys_anti_escalation_notice()}
                </p>
            ) : null}
        </fieldset>
    )
}
