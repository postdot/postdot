import type { PostdotClient } from '@postdot/client'
import {
    capabilitiesForAutonomy,
    summarizeAutonomy,
    type AgentAutonomy,
} from '@postdot/core/agent-autonomy'

import { read, routesOf, settled, type Call } from './routes'
import { studioKey, type StudioMessageKey } from './studio-messages'

/** The keys of the person, and the agents they let in from a browser. */

/** What a key may be limited to, in Studio's order and words. */
export const projectActions: readonly (readonly [string, StudioMessageKey])[] = [
    ['project:read', studioKey('api_keys_action_read_project')],
    ['project:manage', studioKey('lifecycle_api_manage')],
    ['project:access_manage', studioKey('api_keys_action_manage_project_access')],
    ['project:permanently_delete', studioKey('lifecycle_api_delete')],
    ['publication:draft', studioKey('api_keys_action_write_drafts_label')],
    ['publication:manage', studioKey('api_keys_action_manage_publications')],
    ['publication:approve', studioKey('api_keys_action_approve_publications')],
    ['publication:dispatch', studioKey('api_keys_action_dispatch_publications')],
    ['publication:record', studioKey('api_keys_action_record_publications')],
    ['publication:delete', studioKey('api_keys_action_delete_posts')],
    ['publication:permanently_delete', studioKey('api_keys_action_permanently_delete_posts')],
    ['publication:remove_remote', studioKey('api_keys_action_remove_remote_publications')],
    ['channel:manage', studioKey('api_keys_action_manage_channels')],
    ['channel:share', studioKey('api_keys_action_share_channels')],
    ['media:manage', studioKey('api_keys_action_manage_media')],
    ['media:permanently_delete', studioKey('api_keys_action_delete_media')],
    ['analytics:refresh', studioKey('api_keys_action_refresh_analytics')],
    ['webhook:manage', studioKey('api_keys_action_manage_webhooks')],
    ['conversation:read', studioKey('api_keys_action_read_conversations')],
    ['conversation:write', studioKey('shared_key_write')],
    ['conversation:manage', studioKey('shared_key_manage')],
    ['conversation:approve', studioKey('shared_key_approve')],
    ['memory:read', studioKey('api_keys_action_read_memory')],
    ['memory:write', studioKey('api_keys_action_write_memory')],
    ['notifications:read', studioKey('api_keys_action_read_notifications_title')],
    ['notifications:write', studioKey('api_keys_action_write_notifications_title')],
    ['guidelines:read', studioKey('guideline_cap_read')],
    ['guidelines:write', studioKey('guideline_cap_write')],
    ['browser:read', studioKey('api_keys_action_read_browser')],
    ['browser:write', studioKey('api_keys_action_write_browser')],
    ['browser:manage', studioKey('api_keys_action_manage_browser')],
    ['browser:lend', studioKey('api_keys_action_lend_tab')],
    ['bot:read', studioKey('api_keys_action_read_bots_label')],
    ['bot:write', studioKey('api_keys_action_write_bots_label')],
    ['automation:read', studioKey('api_keys_action_read_automations_label')],
    ['automation:write', studioKey('api_keys_action_write_automations_label')],
]

/** Only an administrator of the installation gives this one. */
export const INSTALLATION_ACTION = 'instance:admin'

export const adminActions: readonly (readonly [string, StudioMessageKey])[] = [
    ['workspace:manage', studioKey('api_keys_action_manage_workspaces')],
    ['api_key:manage', studioKey('api_keys_action_manage_api_keys')],
    [INSTALLATION_ACTION, studioKey('api_keys_action_administer_instance')],
]

/** Every project or action, or only those named. */
export type Reach = 'all' | readonly string[]

export interface ApiKey {
    readonly id: string
    readonly name: string
    readonly projectAccess: Reach
    readonly actionAccess: Reach
    readonly expiresAt: number | null
    readonly lastUsedAt: number | null
    readonly lastClient: string | null
    readonly origin: 'quick-start' | 'manual'
}

export interface Grant {
    readonly id: string
    readonly clientName: string
    readonly projectIds: readonly string[]
    readonly capabilities: readonly string[]
    readonly lastUsedAt: number | null
    readonly lastClient: string | null
}

export interface KeyScope {
    readonly projects: Reach
    readonly actions: Reach
}

export const KEY_DAYS = [30, 90, 180, 365] as const
export type KeyDays = (typeof KEY_DAYS)[number]
const DAY_MS = 86_400_000

/** The levels offered when a key is made, in Studio's words. */
export const autonomyWords: Readonly<
    Record<AgentAutonomy, { readonly label: StudioMessageKey; readonly note: StudioMessageKey }>
> = {
    drafts: {
        label: studioKey('agent_autonomy_drafts_label'),
        note: studioKey('agent_autonomy_drafts_description'),
    },
    asks: {
        label: studioKey('agent_autonomy_asks_label'),
        note: studioKey('agent_autonomy_asks_description'),
    },
    full: {
        label: studioKey('agent_autonomy_full_label'),
        note: studioKey('agent_autonomy_full_description'),
    },
}

/** What a key amounts to: its level, then administration when it holds any. */
export function rightsWords(actions: Reach): readonly StudioMessageKey[] {
    const { administration, autonomy } = summarizeAutonomy(actions)
    return [
        autonomy === 'read'
            ? studioKey('agent_autonomy_read_label')
            : autonomy === 'other'
              ? studioKey('api_keys_action_access_selected')
              : autonomyWords[autonomy].label,
        ...(administration ? [studioKey('agent_administration_label')] : []),
    ]
}

export const actionsOfLevel = (autonomy: AgentAutonomy, administration: boolean): Reach =>
    capabilitiesForAutonomy(autonomy, administration) ?? 'all'

interface ScopeBody {
    readonly projectIds: readonly string[] | null
    readonly actionAccess: readonly string[] | null
    readonly autonomy: AgentAutonomy
    readonly administration: boolean
}

/** A level is sent as such, so that the server decides what it holds. */
function rightsBody(actions: Reach): Partial<ScopeBody> {
    const { administration, autonomy, standard } = summarizeAutonomy(actions)
    return standard && autonomy !== 'read' && autonomy !== 'other'
        ? { autonomy, administration }
        : { actionAccess: listed(actions) }
}

interface Routes {
    readonly 'api-keys': {
        (args: { readonly keyId: string }): {
            readonly patch: Call<unknown, Partial<ScopeBody>>
            readonly delete: Call<unknown>
        }
        readonly get: Call<{ readonly keys: readonly ApiKey[] }>
        readonly post: Call<
            { readonly token: string },
            Partial<ScopeBody> & { readonly name?: string; readonly expiresAt: number }
        >
    }
    readonly oauth: {
        readonly grants: {
            (args: { readonly grantId: string }): { readonly delete: Call<unknown> }
            readonly get: Call<{ readonly grants: readonly Grant[] }>
        }
    }
}

const routes = (client: PostdotClient) => routesOf<Routes>(client)

const listed = (reach: Reach) => (reach === 'all' ? null : [...reach])

/** The grants are left out for whoever may not read them: the keys still work. */
export async function readKeysAndAgents(client: PostdotClient) {
    const [keys, grants] = await Promise.all([
        routes(client)['api-keys'].get().then(read),
        routes(client)
            .oauth.grants.get()
            .then(read)
            .catch(() => null),
    ])
    return { keys: keys.keys, grants: grants?.grants ?? null }
}

/** Gives the key itself, which the server says only this once. */
export async function createKey(
    client: PostdotClient,
    { name, days, projects, actions }: KeyScope & { readonly name: string; readonly days: KeyDays }
): Promise<string> {
    const answer = await routes(client)['api-keys'].post({
        ...(name.trim() === '' ? {} : { name: name.trim() }),
        projectIds: listed(projects),
        ...rightsBody(actions),
        expiresAt: Date.now() + days * DAY_MS,
    })
    return read(answer).token
}

const same = (a: Reach, b: Reach) =>
    a === 'all' || b === 'all'
        ? a === b
        : a.length === b.length && a.every(value => b.includes(value))

/** Only what was changed, so that a key is not refused for what it already had. */
export function scopeChanges(key: ApiKey, { projects, actions }: KeyScope): Partial<ScopeBody> {
    return {
        ...(same(key.projectAccess, projects) ? {} : { projectIds: listed(projects) }),
        ...(same(key.actionAccess, actions) ? {} : rightsBody(actions)),
    }
}

export async function changeKey(client: PostdotClient, key: ApiKey, scope: KeyScope) {
    const changes = scopeChanges(key, scope)
    if (Object.keys(changes).length === 0) return
    settled(await routes(client)['api-keys']({ keyId: key.id }).patch(changes))
}

export async function revokeKey(client: PostdotClient, keyId: string) {
    settled(await routes(client)['api-keys']({ keyId }).delete())
}

export async function revokeGrant(client: PostdotClient, grantId: string) {
    settled(await routes(client).oauth.grants({ grantId }).delete())
}

export const isScopeComplete = ({ projects, actions }: KeyScope): boolean =>
    projects.length > 0 && actions.length > 0

/** Some actions reach past any one project, and are worth nothing on a key held to a few. */
export const needsEveryProject = ({ projects, actions }: KeyScope): boolean =>
    projects !== 'all' &&
    actions !== 'all' &&
    actions.some(
        action =>
            action === 'workspace:manage' ||
            action === INSTALLATION_ACTION ||
            action.startsWith('conversation:')
    )
