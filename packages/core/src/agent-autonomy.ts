/**
 * How far an agent may go on its own, chosen when its key is made. A level is a readable name for a
 * set of rights; the rights themselves are what the server checks.
 *
 * Administration is a separate choice: people, keys, workspaces, the installation, and deleting for
 * good. Full autonomy never brings it along silently.
 */
export const agentAutonomyLevels = ['drafts', 'asks', 'full'] as const
export type AgentAutonomy = (typeof agentAutonomyLevels)[number]

/** What a request that names no level gets, everywhere a key can be made. */
export const defaultAgentAutonomy: AgentAutonomy = 'asks'

const prepares = ['project:read', 'media:manage', 'guidelines:read', 'notifications:read'] as const

const levels = {
    drafts: [...prepares, 'publication:draft'],
    asks: [...prepares, 'publication:manage'],
    full: [
        'project:read',
        'project:manage',
        'publication:manage',
        'publication:dispatch',
        'publication:record',
        'publication:delete',
        'publication:remove_remote',
        'publication:approve',
        'channel:manage',
        'channel:share',
        'media:manage',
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
    ],
} as const satisfies Record<AgentAutonomy, readonly string[]>

export const administrationCapabilities = [
    'project:access_manage',
    'project:permanently_delete',
    'publication:permanently_delete',
    'media:permanently_delete',
    'workspace:manage',
    'api_key:manage',
    'instance:admin',
] as const

export type AgentAutonomyCapability =
    | (typeof levels)[AgentAutonomy][number]
    | (typeof administrationCapabilities)[number]

/** Null stands for every right, those of later releases included. */
export function capabilitiesForAutonomy(
    autonomy: AgentAutonomy,
    administration: boolean
): readonly AgentAutonomyCapability[] | null {
    if (autonomy === 'full' && administration) return null
    return [...levels[autonomy], ...(administration ? administrationCapabilities : [])]
}

/**
 * What a set of rights amounts to, whoever chose it. Without any right to write posts it is `read`
 * when it only reads, and `other` when it does something else, such as managing channels.
 */
export interface AutonomySummary {
    readonly autonomy: AgentAutonomy | 'read' | 'other'
    readonly administration: boolean
    /** Exactly what the level gives, neither less nor more. */
    readonly standard: boolean
}

export function summarizeAutonomy(rights: 'all' | readonly string[]): AutonomySummary {
    if (rights === 'all') return { autonomy: 'full', administration: true, standard: true }
    const held = new Set(rights)
    const administration = administrationCapabilities.some(right => held.has(right))
    // Deciding somebody else's request puts a post on the calendar too.
    const autonomy =
        held.has('publication:dispatch') || held.has('publication:approve')
            ? 'full'
            : held.has('publication:manage')
              ? 'asks'
              : held.has('publication:draft')
                ? 'drafts'
                : rights.every(right => right.endsWith(':read'))
                  ? 'read'
                  : 'other'
    if (autonomy === 'read' || autonomy === 'other')
        return { autonomy, administration, standard: false }
    const expected = capabilitiesForAutonomy(autonomy, administration)
    return {
        autonomy,
        administration,
        standard:
            expected !== null &&
            expected.length === held.size &&
            expected.every(right => held.has(right)),
    }
}
