import {
    nonInteractiveConnectProviders,
    providerAnalyticsIds,
} from '../../providers/operation-registry'

export const postdotApiKeyCapabilities = [
    'project:read',
    'project:manage',
    'project:permanently_delete',
    'publication:draft',
    'publication:manage',
    'publication:dispatch',
    'publication:record',
    'publication:delete',
    'publication:permanently_delete',
    'publication:remove_remote',
    'channel:manage',
    'channel:share',
    'media:manage',
    'analytics:refresh',
    'media:permanently_delete',
    'project:access_manage',
    'publication:approve',
    'webhook:manage',
    'workspace:manage',
    'api_key:manage',
    'instance:admin',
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
    'bot:read',
    'bot:write',
    'automation:read',
    'automation:write',
] as const

export type PostdotApiKeyCapability = (typeof postdotApiKeyCapabilities)[number]
export type PostdotApiKeyPermissions = Record<string, readonly string[]> | null

export function apiKeyHasCapability(
    permissions: PostdotApiKeyPermissions,
    capability: PostdotApiKeyCapability
): boolean {
    if (permissions === null) return true

    if (capability === 'guidelines:read' && permissions.project?.includes('read')) return true
    // Writing drafts is the part of managing posts that asks nobody and shares nothing outside.
    if (capability === 'publication:draft' && permissions.publication?.includes('manage'))
        return true
    // Whoever may publish may say that a person did.
    if (capability === 'publication:record' && permissions.publication?.includes('dispatch'))
        return true
    const [resource, action] = capabilityStatements[capability]
    return permissions[resource]?.includes(action) ?? false
}

const capabilityStatements: Record<PostdotApiKeyCapability, readonly [string, string]> = {
    'project:read': ['project', 'read'],
    'project:manage': ['project', 'manage'],
    'project:permanently_delete': ['project', 'permanently_delete'],
    'publication:draft': ['publication', 'draft'],
    'publication:manage': ['publication', 'manage'],
    'publication:dispatch': ['publication', 'dispatch'],
    'publication:record': ['publication', 'record'],
    'publication:delete': ['publication', 'delete'],
    'publication:permanently_delete': ['publication', 'permanently_delete'],
    'publication:remove_remote': ['publication', 'remove_remote'],
    'channel:manage': ['channel', 'manage'],
    'channel:share': ['channel', 'share'],
    'media:manage': ['media', 'manage'],
    'analytics:refresh': ['analytics', 'refresh'],
    'media:permanently_delete': ['media', 'permanently_delete'],
    'project:access_manage': ['project', 'access_manage'],
    'publication:approve': ['publication', 'approve'],
    'webhook:manage': ['webhook', 'manage'],
    'workspace:manage': ['workspace', 'manage'],
    'api_key:manage': ['api_key', 'manage'],
    'instance:admin': ['instance', 'admin'],
    'conversation:read': ['conversation', 'read'],
    'conversation:write': ['conversation', 'write'],
    'conversation:manage': ['conversation', 'manage'],
    'conversation:approve': ['conversation', 'approve'],
    'memory:read': ['memory', 'read'],
    'memory:write': ['memory', 'write'],
    'notifications:read': ['notifications', 'read'],
    'notifications:write': ['notifications', 'write'],
    'guidelines:read': ['guidelines', 'read'],
    'guidelines:write': ['guidelines', 'write'],
    'browser:read': ['browser', 'read'],
    'browser:write': ['browser', 'write'],
    'browser:manage': ['browser', 'manage'],
    'browser:lend': ['browser', 'lend'],
    'bot:read': ['bot', 'read'],
    'bot:write': ['bot', 'write'],
    'automation:read': ['automation', 'read'],
    'automation:write': ['automation', 'write'],
}

export function permissionsForCapabilities(
    capabilities: readonly PostdotApiKeyCapability[]
): Record<string, string[]>
export function permissionsForCapabilities(capabilities: null): null
export function permissionsForCapabilities(
    capabilities: readonly PostdotApiKeyCapability[] | null
): Record<string, string[]> | null {
    if (capabilities === null) return null

    const permissions: Record<string, string[]> = {}
    for (const capability of capabilities) {
        const [resource, action] = capabilityStatements[capability]
        const actions = permissions[resource] ?? []
        if (!actions.includes(action)) actions.push(action)
        permissions[resource] = actions
    }
    return permissions
}

export function capabilitiesForPermissions(
    permissions: PostdotApiKeyPermissions
): 'all' | PostdotApiKeyCapability[] {
    if (permissions === null) return 'all'

    return postdotApiKeyCapabilities.filter(capability => {
        const [resource, action] = capabilityStatements[capability]
        return permissions[resource]?.includes(action) ?? false
    })
}

/**
 * Translate an API request to one explicitly allowed capability. Unknown
 * and session-only routes return null and therefore fail closed for all keys.
 */
export function requiredApiKeyCapability(
    method: string,
    requestPath: string
): PostdotApiKeyCapability | null {
    const normalizedMethod = method.toUpperCase()
    const segments = requestPath.split('?')[0]?.split('/').filter(Boolean) ?? []

    if (segments[0] !== 'api') return null

    if (segments[1] === 'access') {
        if (segments.length === 2 && normalizedMethod === 'GET') return 'project:read'
        // `postdot doctor` reads its own key's ceiling, so any project key may ask.
        if (segments.length === 3 && segments[2] === 'key' && normalizedMethod === 'GET')
            return 'project:read'
        if (segments[2] === 'members') {
            if (
                segments.length === 3 &&
                (normalizedMethod === 'GET' || normalizedMethod === 'POST')
            )
                return 'instance:admin'
            if (segments.length === 4 && normalizedMethod === 'PATCH') return 'instance:admin'
            if (segments.length === 5 && segments[4] === 'api-keys' && normalizedMethod === 'GET')
                return 'instance:admin'
            if (
                segments.length === 6 &&
                segments[4] === 'api-keys' &&
                normalizedMethod === 'DELETE'
            )
                return 'instance:admin'
            return null
        }
        if (segments[2] === 'invitations') {
            if (
                segments.length === 3 &&
                (normalizedMethod === 'GET' || normalizedMethod === 'POST')
            )
                return 'instance:admin'
            if (segments.length === 4 && segments[3] !== 'accept' && normalizedMethod === 'DELETE')
                return 'instance:admin'
            return null
        }
        return null
    }

    if (segments[1] === 'api-keys') {
        if (segments.length === 2 && (normalizedMethod === 'GET' || normalizedMethod === 'POST'))
            return 'api_key:manage'
        if (
            segments.length === 3 &&
            (normalizedMethod === 'PATCH' || normalizedMethod === 'DELETE')
        )
            return 'api_key:manage'
        return null
    }

    if (segments[1] === 'instance') {
        // The one instance route API keys may call: rotating the push
        // installation key, an installation-administrator action like the
        // settings routes below. Everything else under /instance stays
        // session-only and fails closed.
        if (
            segments.length === 4 &&
            segments[2] === 'push-identity' &&
            segments[3] === 'rotate' &&
            normalizedMethod === 'POST'
        )
            return 'instance:admin'
        return null
    }

    if (segments[1] === 'categories') {
        if (segments.length === 2) {
            if (normalizedMethod === 'GET') return 'project:read'
            if (normalizedMethod === 'POST') return 'instance:admin'
            return null
        }
        if (segments.length === 3 && normalizedMethod === 'PATCH') return 'instance:admin'
        if (
            segments.length === 4 &&
            ['archive', 'restore'].includes(segments[3]!) &&
            normalizedMethod === 'POST'
        ) {
            return 'instance:admin'
        }
        return null
    }

    if (segments[1] === 'channel-profile-presets') {
        return segments.length === 2 && normalizedMethod === 'GET' ? 'project:read' : null
    }

    if (segments[1] === 'search') {
        return segments.length === 2 && normalizedMethod === 'GET' ? 'project:read' : null
    }

    if (segments[1] === 'resource-removals') {
        return segments.length === 2 && normalizedMethod === 'GET' ? 'project:read' : null
    }

    // Which metrics each platform reports is static catalog data: it names no project
    // and no account, so the shared read grant is enough to fill a dashboard legend.
    if (segments[1] === 'analytics') {
        return segments.length === 3 &&
            segments[2] === 'provider-metrics' &&
            normalizedMethod === 'GET'
            ? 'project:read'
            : null
    }

    // An archive link names one file and nothing else; the caller still signs in.
    if (segments[1] === 'project-exports') {
        return segments.length === 3 && normalizedMethod === 'GET' ? 'project:read' : null
    }

    // Importing writes a new project into the key's workspace.
    if (segments[1] === 'exports' && segments[2] === 'import') {
        return segments.length === 3 && normalizedMethod === 'POST' ? 'project:manage' : null
    }

    if (segments[1] === 'identity-images') {
        return segments.length === 3 && normalizedMethod === 'GET' ? 'project:read' : null
    }

    if (segments[1] === 'diagnostics') {
        if (segments.length === 3) {
            if (segments[2] === 'checks' && normalizedMethod === 'POST') return 'instance:admin'
            if (segments[2] === 'problems' && normalizedMethod === 'GET') return 'instance:admin'
            if (segments[2] === 'report' && normalizedMethod === 'GET') return 'instance:admin'
        }
        return null
    }

    // Personal notification settings (the key owner's own alert routing).
    if (segments[1] === 'user' && segments[2] === 'notification-settings') {
        return normalizedMethod === 'GET' ? 'notifications:read' : 'notifications:write'
    }

    // Mobile push devices (ADR-115): same owner-scoped capability family.
    if (segments[1] === 'user' && segments[2] === 'push-devices') {
        return normalizedMethod === 'GET' ? 'notifications:read' : 'notifications:write'
    }

    // The notification inbox and its in-app preferences, for the key owner. Marking
    // a notice read or archived is a write on their own inbox and nothing else.
    if (segments[1] === 'notifications') {
        if (segments.length === 2 && normalizedMethod === 'GET') return 'notifications:read'
        if (
            segments.length === 4 &&
            (segments[3] === 'read' || segments[3] === 'archive') &&
            normalizedMethod === 'POST'
        ) {
            return 'notifications:write'
        }
        // The live stream stays session-only like every other SSE route.
        return null
    }

    if (segments[1] === 'notification-preferences') {
        if (segments.length === 2 && normalizedMethod === 'GET') return 'notifications:read'
        if (segments.length === 3 && normalizedMethod === 'PATCH') return 'notifications:write'
        return null
    }

    // The browser extension asks to show Studio in its panel (SPEC-031).
    if (segments[1] === 'extension')
        return segments[2] === 'studio-frame' && normalizedMethod === 'POST' ? 'browser:lend' : null

    if (segments[1] === 'assistant') {
        if (segments[2] === 'dots') {
            const [, resource] = segments.slice(3)
            const depth = segments.length - 3
            if (
                normalizedMethod === 'GET' &&
                (depth <= 1 ||
                    (depth === 2 &&
                        ['lines', 'cards', 'memory', 'permissions', 'waking'].includes(
                            resource ?? ''
                        )) ||
                    (depth === 3 && resource === 'lines' && segments[5] === 'search'))
            )
                return 'bot:read'
            if (
                normalizedMethod === 'POST' &&
                (depth === 0 ||
                    (depth === 2 &&
                        ['pause', 'resume', 'messages', 'permissions'].includes(resource ?? '')) ||
                    (depth === 3 && resource === 'cards'))
            )
                return 'bot:write'
            if (
                ['PATCH', 'DELETE'].includes(normalizedMethod) &&
                (depth === 1 || (depth === 3 && resource === 'memory'))
            )
                return 'bot:write'
            if (normalizedMethod === 'DELETE' && depth === 3 && resource === 'waking')
                return 'bot:write'
            return null
        }
        if (segments.length === 3 && segments[2] === 'search' && normalizedMethod === 'GET')
            return 'conversation:read'
        // The browser extension answers for the tab its person lent (SPEC-031, step 3).
        if (segments[2] === 'lent-tab') return 'browser:lend'
        // Shared Assistant conversations (SPEC-021 step 4). Private conversation routes stay
        // closed to keys: only the shared contract is exposed here.
        if (segments[2] === 'shared') {
            const shared = segments.slice(3)
            if (shared[0] === 'search' && shared.length === 1)
                return normalizedMethod === 'GET' ? 'conversation:read' : null
            if (
                (shared[0] === 'mention-candidates' || shared[0] === 'models') &&
                shared.length === 1
            )
                return normalizedMethod === 'GET' ? 'conversation:read' : null
            if (shared[0] === 'inbox') {
                if (shared.length === 1)
                    return normalizedMethod === 'GET' ? 'conversation:read' : null
                if (shared[1] === 'read' && shared.length === 2)
                    return normalizedMethod === 'POST' ? 'conversation:read' : null
                return null
            }
            if (shared[0] !== 'conversations') return null
            const detail = shared.slice(1)
            if (detail.length === 0) {
                if (normalizedMethod === 'GET') return 'conversation:read'
                return normalizedMethod === 'POST' ? 'conversation:write' : null
            }
            if (detail.length === 1) {
                if (normalizedMethod === 'GET') return 'conversation:read'
                if (normalizedMethod === 'DELETE') return 'conversation:manage'
                return normalizedMethod === 'PATCH' ? 'conversation:manage' : null
            }
            if (detail.length === 2) {
                if (detail[1] === 'messages')
                    return normalizedMethod === 'GET'
                        ? 'conversation:read'
                        : normalizedMethod === 'POST'
                          ? 'conversation:write'
                          : null
                if (detail[1] === 'status')
                    return normalizedMethod === 'GET' ? 'conversation:read' : null
                // A live event stream stays session-only, like every other SSE route: no key can
                // hold a stream open, so a key grants no capability here.
                if (detail[1] === 'events') return null
                if (detail[1] === 'stop')
                    return normalizedMethod === 'POST' ? 'conversation:write' : null
                if (detail[1] === 'lifecycle')
                    return normalizedMethod === 'POST' ? 'conversation:manage' : null
                // Joining is a write on the conversation: it never grants anything, but only a
                // participant may enter the roster.
                if (detail[1] === 'participants')
                    return normalizedMethod === 'POST' ? 'conversation:write' : null
                return null
            }
            // A participant leaves their own roster entry.
            if (detail.length === 3 && detail[1] === 'participants' && detail[2] === 'me')
                return normalizedMethod === 'DELETE' ? 'conversation:write' : null
            // One approval decision: the pinned call id and the decision follow the resource.
            if (detail.length === 4 && detail[1] === 'approvals')
                return normalizedMethod === 'POST' ? 'conversation:approve' : null
            return null
        }
        // Assistant memory (ADR-106): the key owner's own preferences only.
        if (segments[2] === 'memories') {
            if (segments.length === 3) {
                if (normalizedMethod === 'GET') return 'memory:read'
                if (normalizedMethod === 'POST' || normalizedMethod === 'DELETE')
                    return 'memory:write'
                return null
            }
            if (segments.length === 4 && segments[3] === 'export')
                return normalizedMethod === 'GET' ? 'memory:read' : null
            if (
                segments.length === 4 &&
                (normalizedMethod === 'PATCH' || normalizedMethod === 'DELETE')
            )
                return 'memory:write'
            return null
        }
        if (segments[2] === 'memory-settings' && segments.length === 3) {
            if (normalizedMethod === 'GET') return 'memory:read'
            if (normalizedMethod === 'PUT') return 'memory:write'
        }
        // Private conversation tab strips (SPEC-022 PR 3) follow the spec
        // capabilities; the handler still enforces ownership and project
        // scope. Other private conversation routes stay closed to keys.
        if (
            segments[2] === 'conversations' &&
            segments[4] === 'browser' &&
            segments[5] === 'tabs'
        ) {
            if (segments.length === 6 && normalizedMethod === 'GET') return 'browser:read'
            if (segments.length === 6 && normalizedMethod === 'POST') return 'browser:write'
            if (segments.length === 7 && normalizedMethod === 'DELETE') return 'browser:write'
            if (segments.length === 8 && segments[7] === 'activate' && normalizedMethod === 'POST')
                return 'browser:write'
            return null
        }
        return null
    }

    if (segments[1] === 'settings') {
        if (segments[2] === 'composer-assist') {
            if (segments.length === 3 && (normalizedMethod === 'GET' || normalizedMethod === 'PUT'))
                return 'instance:admin'
            return null
        }
        if (segments[2] === 'email') {
            if (segments.length === 3 && (normalizedMethod === 'GET' || normalizedMethod === 'PUT'))
                return 'instance:admin'
            if (segments.length === 4 && segments[3] === 'test' && normalizedMethod === 'POST')
                return 'instance:admin'
            return null
        }
        if (segments[2] === 'assistant') {
            if (segments.length === 4 && segments[3] === 'guideline-limits')
                return normalizedMethod === 'GET' || normalizedMethod === 'PUT'
                    ? 'instance:admin'
                    : null
            if (segments.length === 3 && (normalizedMethod === 'GET' || normalizedMethod === 'PUT'))
                return 'instance:admin'
            if (segments.length === 4 && segments[3] === 'test' && normalizedMethod === 'POST')
                return 'instance:admin'
            if (segments.length === 4 && segments[3] === 'models' && normalizedMethod === 'GET')
                return 'instance:admin'
            if (
                segments.length === 4 &&
                segments[3] === 'connections' &&
                (normalizedMethod === 'GET' || normalizedMethod === 'POST')
            )
                return 'instance:admin'
            if (
                segments.length === 5 &&
                segments[3] === 'connections' &&
                segments[4] === 'test' &&
                normalizedMethod === 'POST'
            )
                return 'instance:admin'
            if (
                segments.length === 5 &&
                segments[3] === 'connections' &&
                segments[4] !== 'test' &&
                (normalizedMethod === 'PUT' || normalizedMethod === 'DELETE')
            )
                return 'instance:admin'
            if (
                segments.length === 4 &&
                segments[3] === 'memories' &&
                (normalizedMethod === 'GET' || normalizedMethod === 'DELETE')
            )
                return 'instance:admin'
            if (
                segments.length === 4 &&
                (segments[3] === 'transcription' || segments[3] === 'web-search') &&
                (normalizedMethod === 'GET' || normalizedMethod === 'PUT')
            )
                return 'instance:admin'
            if (
                segments.length === 5 &&
                ((segments[3] === 'transcription' &&
                    (segments[4] === 'test' || segments[4] === 'models')) ||
                    (segments[3] === 'web-search' && segments[4] === 'test')) &&
                normalizedMethod === 'POST'
            )
                return 'instance:admin'
            if (segments.length === 4 && segments[3] === 'usage' && normalizedMethod === 'GET')
                return 'instance:admin'
            if (
                segments.length === 5 &&
                segments[3] === 'usage' &&
                segments[4] === 'budgets' &&
                normalizedMethod === 'PUT'
            )
                return 'instance:admin'
            return null
        }
        // The collection ladder is one installation-wide switch the assistant may
        // read and change behind the usual confirmation of a write tool.
        if (segments[2] === 'analytics') {
            if (segments.length === 3 && (normalizedMethod === 'GET' || normalizedMethod === 'PUT'))
                return 'instance:admin'
            return null
        }
        // Feed polling reaches the network on the installation's behalf, so its one
        // switch stays with an installation administrator, like the collection ladder.
        if (segments[2] === 'feeds') {
            if (segments.length === 3 && (normalizedMethod === 'GET' || normalizedMethod === 'PUT'))
                return 'instance:admin'
            return null
        }
        if (segments[2] === 'single-sign-on') {
            if (segments.length === 3 && (normalizedMethod === 'GET' || normalizedMethod === 'PUT'))
                return 'instance:admin'
            return null
        }
        if (segments[2] === 'trash') {
            if (segments.length === 3 && (normalizedMethod === 'GET' || normalizedMethod === 'PUT'))
                return 'instance:admin'
            return null
        }
        // Keys list, make, schedule and delete backups. Whatever shows a backup or puts one
        // in place asks a person for their password, so it fails closed here.
        if (segments[2] === 'backups') {
            if (segments.length === 3 && ['GET', 'PUT', 'POST'].includes(normalizedMethod))
                return 'instance:admin'
            if (segments.length === 4 && segments[3] === 'history' && normalizedMethod === 'GET')
                return 'instance:admin'
            if (
                segments.length === 4 &&
                // The bucket and a prepared restore are not backups, which end with .tar.
                !['bucket', 'check'].includes(segments[3]!) &&
                normalizedMethod === 'DELETE'
            )
                return 'instance:admin'
            return null
        }
        if (segments[2] === 'media') {
            if (segments.length === 3 && (normalizedMethod === 'GET' || normalizedMethod === 'PUT'))
                return 'instance:admin'
            return null
        }
        if (segments[2] === 'labs' || segments[2] === 'error-reporting' || segments[2] === 'gif') {
            if (segments.length === 3 && (normalizedMethod === 'GET' || normalizedMethod === 'PUT'))
                return 'instance:admin'
            return null
        }
        if (segments[2] === 'usage-telemetry') {
            if (segments.length === 3 && (normalizedMethod === 'GET' || normalizedMethod === 'PUT'))
                return 'instance:admin'
            return null
        }
        if (segments[2] === 'security') {
            if (segments.length === 3 && (normalizedMethod === 'GET' || normalizedMethod === 'PUT'))
                return 'instance:admin'
            return null
        }
        if (
            (segments[2] === 'github' || segments[2] === 'google-drive') &&
            segments.length === 3 &&
            ['GET', 'PUT'].includes(normalizedMethod)
        )
            return 'instance:admin'
        if (segments[2] === 'updates') {
            if (segments.length === 3 && (normalizedMethod === 'GET' || normalizedMethod === 'PUT'))
                return 'instance:admin'
            // The latest release the server checked for, so the CLI and MCP read what Studio reads.
            if (segments.length === 4 && segments[3] === 'latest' && normalizedMethod === 'GET')
                return 'instance:admin'
            return null
        }
        if (segments[2] === 'recovery') {
            if (segments.length === 3 && normalizedMethod === 'GET') return 'instance:admin'
            if (segments.length === 4 && segments[3] === 'resume' && normalizedMethod === 'POST')
                return 'instance:admin'
            return null
        }
        if (segments[2] === 'provider-setup') {
            if (segments.length === 3 && normalizedMethod === 'GET') return 'instance:admin'
            if (segments.length === 5 && segments[4] === 'test' && normalizedMethod === 'POST')
                return 'instance:admin'
            return null
        }
        if (segments[2] === 'provider-applications') {
            if (
                segments.length === 3 &&
                (normalizedMethod === 'GET' || normalizedMethod === 'POST')
            )
                return 'instance:admin'
            if (segments.length === 4 && normalizedMethod === 'PATCH') return 'instance:admin'
            if (segments.length === 5 && segments[4] === 'usage' && normalizedMethod === 'GET')
                return 'instance:admin'
            return null
        }
        return null
    }

    if (segments[1] === 'workspaces') {
        if (segments.length === 2) {
            if (normalizedMethod === 'GET') return 'project:read'
            if (normalizedMethod === 'POST') return 'workspace:manage'
            return null
        }
        if (segments.length === 3) {
            return normalizedMethod === 'GET' ? 'project:read' : null
        }
        if (segments[3] === 'website' || segments[3] === 'name') {
            return segments.length === 4 && normalizedMethod === 'PUT' ? 'workspace:manage' : null
        }
        if (segments[3] === 'image') {
            if (
                segments.length === 4 &&
                (normalizedMethod === 'POST' || normalizedMethod === 'DELETE')
            ) {
                return 'workspace:manage'
            }
            if (
                segments.length === 5 &&
                ['url', 'favicon'].includes(segments[4] ?? '') &&
                normalizedMethod === 'POST'
            ) {
                return 'workspace:manage'
            }
            return null
        }
        if (segments[3] === 'lifecycle') {
            if (segments.length === 4 && normalizedMethod === 'GET') return 'project:read'
            if (segments.length === 4 && normalizedMethod === 'DELETE')
                return 'project:permanently_delete'
            if (
                segments.length === 5 &&
                ['archive', 'restore'].includes(segments[4]!) &&
                normalizedMethod === 'POST'
            ) {
                return 'workspace:manage'
            }
            return null
        }
        if (segments[3] === 'members') {
            if (
                segments.length === 5 &&
                (normalizedMethod === 'PATCH' || normalizedMethod === 'DELETE')
            )
                return 'workspace:manage'
            return null
        }
        if (segments[3] === 'teams') {
            if (segments.length === 4 && normalizedMethod === 'POST') return 'workspace:manage'
            if (segments.length === 5 && normalizedMethod === 'PATCH') return 'workspace:manage'
            if (segments.length === 5 && normalizedMethod === 'DELETE') return 'workspace:manage'
            if (segments.length === 6 && segments[5] === 'members') {
                if (normalizedMethod === 'GET') return 'project:read'
                if (normalizedMethod === 'POST') return 'workspace:manage'
                return null
            }
            if (
                segments.length === 7 &&
                segments[5] === 'members' &&
                normalizedMethod === 'DELETE'
            ) {
                return 'workspace:manage'
            }
            return null
        }
        // The workspace roll-up pools every project the key can already read.
        if (segments[3] === 'analytics' && segments.length === 4) {
            return normalizedMethod === 'GET' ? 'project:read' : null
        }
        if (segments[3] === 'clients') {
            if (segments.length === 4 && normalizedMethod === 'GET') return 'project:read'
            if (segments.length === 4 && normalizedMethod === 'POST') return 'workspace:manage'
            if (
                segments.length === 5 &&
                (normalizedMethod === 'PATCH' || normalizedMethod === 'DELETE')
            )
                return 'workspace:manage'
            // Client-group share links (calendar and report) are a workspace
            // manager's call like the client group itself; listing them reads
            // like listing the clients.
            if (segments[5] === 'share-links') {
                if (segments.length === 6 && normalizedMethod === 'GET') return 'project:read'
                if (segments.length === 6 && normalizedMethod === 'POST') return 'workspace:manage'
                if (segments.length === 7 && normalizedMethod === 'DELETE')
                    return 'workspace:manage'
            }
            return null
        }
        if (segments[3] === 'invitations') {
            if (
                segments.length === 4 &&
                (normalizedMethod === 'GET' || normalizedMethod === 'POST')
            )
                return 'workspace:manage'
            if (segments.length === 5 && normalizedMethod === 'DELETE') return 'workspace:manage'
            return null
        }
        // Connection health is a read of what the installation already knows, never a call to
        // the platform, so a read capability is enough.
        if (segments[3] === 'connection-health' && segments.length === 4) {
            return normalizedMethod === 'GET' ? 'project:read' : null
        }
        if (segments[3] === 'channels') {
            if (segments.length === 4 && normalizedMethod === 'GET') return 'project:read'
            if (segments.length !== 6) return null
            if (segments[5] === 'cadence')
                return normalizedMethod === 'GET'
                    ? 'project:read'
                    : normalizedMethod === 'PUT'
                      ? 'channel:manage'
                      : null
            if (
                ['attachments', 'withdraw', 'management'].includes(segments[5]!) &&
                normalizedMethod === 'POST'
            )
                return 'channel:share'
        }
        return null
    }

    if (segments[1] === 'project-overviews' && segments.length === 2) {
        return normalizedMethod === 'GET' ? 'project:read' : null
    }

    if (segments[1] !== 'projects') return null
    if (segments.length === 2) {
        if (normalizedMethod === 'GET') return 'project:read'
        if (normalizedMethod === 'POST') return 'project:manage'
        return null
    }
    if (segments.length < 3) return null

    const resource = segments[3]
    const detail = segments.slice(4)

    if (resource === undefined) {
        return normalizedMethod === 'PATCH' ? 'project:manage' : null
    }

    if (resource === 'assistant') {
        // The project-qualified shared route: the one surface a project-restricted key may use
        // for shared Assistant conversations (SPEC-021 step 4).
        if (detail.length >= 2 && detail[0] === 'shared') {
            if (detail[1] === 'conversations' && detail.length === 2)
                return normalizedMethod === 'GET' ? 'conversation:read' : null
            if (detail[1] === 'search' && detail.length === 2)
                return normalizedMethod === 'GET' ? 'conversation:read' : null
        }
        return null
    }

    if (resource === 'guidelines') {
        if (detail.length === 0 && normalizedMethod === 'GET') return 'guidelines:read'
        if (detail.length === 0 && normalizedMethod === 'POST') return 'guidelines:write'
        if (detail.length === 1 && ['PATCH', 'DELETE'].includes(normalizedMethod))
            return 'guidelines:write'
        return null
    }

    if (resource === 'post-versions') {
        if (detail.length === 0 && normalizedMethod === 'GET') return 'project:read'
        if (detail.length === 1 && normalizedMethod === 'GET') return 'project:read'
        if (detail.length === 0 && normalizedMethod === 'POST') return 'publication:draft'
        if (detail.length !== 2 || normalizedMethod !== 'POST') return null
        // Making the draft, changing what has a date and planning ask for their own rights too.
        if (detail[1] === 'take' || detail[1] === 'channels') return 'publication:draft'
        if (detail[1] === 'leave') return 'publication:delete'
        return detail[1] === 'plan' ? 'publication:dispatch' : null
    }

    if (resource === 'methods') {
        if (normalizedMethod === 'GET') return 'guidelines:read'
        // A trial makes two versions of a post, and asks for that right too.
        if (normalizedMethod === 'POST')
            return detail.length === 0 ||
                (detail.length === 1 &&
                    ['try', 'preview', 'readings', 'propose'].includes(detail[0]!)) ||
                (detail.length === 2 && detail[1] === 'answer')
                ? 'guidelines:write'
                : null
        return detail.length === 1 && ['PATCH', 'DELETE'].includes(normalizedMethod)
            ? 'guidelines:write'
            : null
    }

    if (resource === 'voice') {
        if (detail.length === 1 && normalizedMethod === 'GET') return 'guidelines:read'
        if (normalizedMethod !== 'POST') return null
        if (detail.length === 0 || (detail.length === 1 && detail[0] === 'language'))
            return 'guidelines:write'
        return detail.length === 2 && detail[1] === 'answer' ? 'guidelines:write' : null
    }

    if (resource === 'automations') {
        if (detail.length === 0 && normalizedMethod === 'GET') return 'automation:read'
        if (detail.length === 0 && normalizedMethod === 'POST') return 'automation:write'
        if (detail.length === 1 && normalizedMethod === 'GET') return 'automation:read'
        if (detail.length === 1 && ['PATCH', 'DELETE'].includes(normalizedMethod))
            return 'automation:write'
        if (detail.length === 2 && detail[1] === 'run' && normalizedMethod === 'POST')
            return 'automation:write'
        if (detail.length === 2 && detail[1] === 'runs' && normalizedMethod === 'GET')
            return 'automation:read'
        return null
    }

    if (resource === 'channel-sets') {
        if (detail.length === 0 && normalizedMethod === 'GET') return 'project:read'
        if (detail.length === 0 && normalizedMethod === 'POST') return 'channel:manage'
        if (detail.length === 1 && ['PATCH', 'DELETE'].includes(normalizedMethod))
            return 'channel:manage'
        return null
    }

    if (resource === 'feeds') {
        if (detail.length === 0) {
            if (normalizedMethod === 'GET') return 'project:read'
            if (normalizedMethod === 'POST') return 'project:manage'
            return null
        }
        // `/feeds/items` is a read, `/feeds/settings` a project-level switch.
        if (detail.length === 1 && detail[0] === 'items' && normalizedMethod === 'GET')
            return 'project:read'
        if (detail.length === 1 && detail[0] === 'settings' && normalizedMethod === 'PUT')
            return 'project:manage'
        if (detail.length === 1 && ['PATCH', 'DELETE'].includes(normalizedMethod))
            return 'project:manage'
        return null
    }

    if (resource === 'services' && detail.length === 0 && normalizedMethod === 'GET')
        return 'project:read'
    if (
        resource === 'services' &&
        (detail[0] === 'notion' || detail[0] === 'google-drive') &&
        detail.length === 2 &&
        normalizedMethod === 'DELETE'
    )
        return 'project:manage'
    if (resource === 'services' && detail[0] === 'slack') {
        if (detail.length === 2 && normalizedMethod === 'DELETE') return 'project:manage'
        if (
            detail.length === 3 &&
            ((detail[2] === 'channels' && normalizedMethod === 'GET') ||
                (detail[2] === 'sources' && normalizedMethod === 'POST'))
        )
            return 'project:manage'
        return null
    }
    if (resource === 'services' && detail[0] === 'github') {
        if (detail.length === 1 && normalizedMethod === 'GET') return 'project:read'
        if (detail.length === 2 && normalizedMethod === 'DELETE') return 'project:manage'
        if (
            detail.length === 3 &&
            ((detail[2] === 'repositories' && normalizedMethod === 'GET') ||
                (detail[2] === 'sources' && normalizedMethod === 'POST' && detail[1] !== 'device'))
        )
            return 'project:manage'
        return null
    }
    if (resource === 'sources') {
        if (detail.length === 0) {
            if (normalizedMethod === 'GET') return 'project:read'
            if (normalizedMethod === 'POST') return 'project:manage'
            return null
        }
        if (detail.length === 1) {
            if (normalizedMethod === 'GET') return 'project:read'
            if (['PATCH', 'DELETE'].includes(normalizedMethod)) return 'project:manage'
            return null
        }
        if (
            detail.length === 2 &&
            ['refresh', 'restore'].includes(detail[1]!) &&
            normalizedMethod === 'POST'
        )
            return 'project:manage'
        if (detail.length === 3 && detail[1] === 'documents' && normalizedMethod === 'GET')
            return 'project:read'
        // It lets a bot publish without asking: the right of what acts by itself.
        if (detail.length === 2 && detail[1] === 'ours' && normalizedMethod === 'PUT')
            return 'automation:write'
        return null
    }

    if (resource === 'exports') {
        if (detail.length === 0) {
            if (normalizedMethod === 'GET') return 'project:read'
            if (normalizedMethod === 'POST') return 'project:manage'
            return null
        }
        if (detail.length === 1 && normalizedMethod === 'GET') return 'project:read'
        return null
    }

    if (resource === 'signatures') {
        if (detail.length === 0 && normalizedMethod === 'GET') return 'project:read'
        if (detail.length === 0 && normalizedMethod === 'POST') return 'project:manage'
        if (detail.length === 1 && ['PATCH', 'DELETE'].includes(normalizedMethod))
            return 'project:manage'
        return null
    }

    if (resource === 'past-posts')
        return detail.length === 0 && normalizedMethod === 'GET' ? 'project:read' : null

    if (resource === 'links-page') {
        if (detail.length === 0 && normalizedMethod === 'GET') return 'project:read'
        if (detail.length === 0 && normalizedMethod === 'PUT') return 'project:manage'
        if (detail.length === 1 && detail[0] === 'channels' && normalizedMethod === 'GET')
            return 'project:read'
        // Nothing is saved, but it shows how the page would be changed.
        return detail.length === 1 && detail[0] === 'preview' && normalizedMethod === 'POST'
            ? 'project:read'
            : null
    }

    if (resource === 'website' || resource === 'name') {
        return detail.length === 0 && normalizedMethod === 'PUT' ? 'project:manage' : null
    }

    if (resource === 'client') {
        return detail.length === 0 && normalizedMethod === 'PATCH' ? 'project:manage' : null
    }

    if (resource === 'share-links') {
        // A project calendar share link shows planned and scheduled posts to
        // an outside viewer, so creating and revoking one sits inside the same
        // editing ceiling as a publication review link, not the approve one.
        if (detail.length === 0 && normalizedMethod === 'GET') return 'project:read'
        if (detail.length === 0 && normalizedMethod === 'POST') return 'publication:manage'
        if (detail.length === 1 && normalizedMethod === 'DELETE') return 'publication:manage'
        return null
    }

    if (resource === 'image') {
        if (detail.length === 0 && (normalizedMethod === 'POST' || normalizedMethod === 'DELETE')) {
            return 'project:manage'
        }
        if (
            detail.length === 1 &&
            ['url', 'favicon'].includes(detail[0] ?? '') &&
            normalizedMethod === 'POST'
        ) {
            return 'project:manage'
        }
        return null
    }

    if (resource === 'membership') {
        return detail.length === 0 && normalizedMethod === 'GET' ? 'project:read' : null
    }

    if (resource === 'members') {
        if (detail.length === 0 && normalizedMethod === 'GET') return 'project:read'
        if (detail.length === 1 && (normalizedMethod === 'PATCH' || normalizedMethod === 'DELETE'))
            return 'project:access_manage'
        return null
    }

    if (resource === 'user-grants' || resource === 'team-grants') {
        if (detail.length === 0) {
            if (normalizedMethod === 'GET') return 'project:read'
            if (normalizedMethod === 'POST') return 'project:access_manage'
            return null
        }
        if (detail.length === 1 && (normalizedMethod === 'PATCH' || normalizedMethod === 'DELETE'))
            return 'project:access_manage'
        return null
    }

    if (resource === 'invitations') {
        if (detail.length === 0 && (normalizedMethod === 'GET' || normalizedMethod === 'POST'))
            return 'project:access_manage'
        if (detail.length === 1 && normalizedMethod === 'DELETE') return 'project:access_manage'
        if (detail.length === 2 && detail[1] === 'resend' && normalizedMethod === 'POST')
            return 'project:access_manage'
        return null
    }

    if (resource === 'lifecycle') {
        if (
            (detail.length === 0 || (detail.length === 1 && detail[0] === 'state')) &&
            normalizedMethod === 'GET'
        )
            return 'project:read'
        if (detail.length === 0 && normalizedMethod === 'DELETE')
            return 'project:permanently_delete'
        if (
            detail.length === 1 &&
            ['archive', 'restore'].includes(detail[0]!) &&
            normalizedMethod === 'POST'
        )
            return 'project:manage'
        return null
    }

    if (resource === 'channels') {
        if (detail.length === 0) {
            if (normalizedMethod === 'GET') return 'project:read'
            return normalizedMethod === 'POST' ? 'channel:manage' : null
        }
        // The slot lookup is a read shaped as a POST (its inputs are a body).
        if (detail.length === 1 && detail[0] === 'find-slots' && normalizedMethod === 'POST')
            return 'project:read'

        if (detail.length === 2 && detail[1] === 'website' && normalizedMethod === 'PUT') {
            return 'channel:manage'
        }
        if (
            detail.length === 2 &&
            detail[1] === 'image' &&
            (normalizedMethod === 'POST' || normalizedMethod === 'DELETE')
        ) {
            return 'channel:manage'
        }
        if (
            detail.length === 3 &&
            detail[1] === 'image' &&
            ['url', 'favicon'].includes(detail[2] ?? '') &&
            normalizedMethod === 'POST'
        ) {
            return 'channel:manage'
        }

        // An import writes posts, as a file of posts does; undoing it takes them away for good.
        if (detail[1] === 'past-posts' && detail.length === 2) {
            if (normalizedMethod === 'GET') return 'project:read'
            if (normalizedMethod === 'POST') return 'publication:manage'
            return normalizedMethod === 'DELETE' ? 'publication:permanently_delete' : null
        }
        if (detail.length === 3 && detail[1] === 'past-posts' && detail[2] === 'stop')
            return normalizedMethod === 'POST' ? 'publication:manage' : null

        // Accepting the provider GIF terms is an installation administrator decision, so a
        // delegated key only ever reads the switch.
        if (detail[1] === 'gif' && detail.length === 2)
            return normalizedMethod === 'GET' ? 'project:read' : null
        // Sharing is its own capability: it grants no connection management, dispatch or secret access.
        if (['cadence', 'assistant-instruction'].includes(detail[1] ?? '') && detail.length === 2)
            return normalizedMethod === 'GET'
                ? 'project:read'
                : normalizedMethod === 'PUT'
                  ? 'channel:manage'
                  : null
        if (detail[1] === 'best-time' && detail.length === 2 && normalizedMethod === 'GET')
            return 'project:read'
        if (
            detail[1] === 'best-time' &&
            detail.length === 3 &&
            detail[2] === 'matrix' &&
            normalizedMethod === 'GET'
        )
            return 'project:read'
        // Composer reads through the channel's own connection are reads: they send
        // no credential to the caller and change nothing on the provider.
        if (
            detail[1] === 'composer' &&
            detail.length === 3 &&
            ['emoji', 'mentions'].includes(detail[2] ?? '') &&
            normalizedMethod === 'GET'
        )
            return 'project:read'
        if (detail[1] === 'sharing' && detail.length === 2) {
            return normalizedMethod === 'GET' ? 'project:read' : null
        }
        if (detail[1] === 'attachments' && normalizedMethod === 'POST') {
            if (detail.length === 2) return 'channel:share'
            if (detail.length === 4 && detail[3] === 'withdraw') return 'channel:share'
            return null
        }
        if (detail[1] === 'management' && detail.length === 2) {
            return normalizedMethod === 'POST' ? 'channel:share' : null
        }

        if (detail[1] === 'connection-links') {
            if (detail.length === 2 && normalizedMethod === 'POST') return 'channel:manage'
            return detail.length === 3 && normalizedMethod === 'GET' ? 'channel:manage' : null
        }

        if (detail[1] === 'publisher') {
            if (detail.length === 2 && normalizedMethod === 'GET') return 'project:read'
            if (detail.length === 2 && normalizedMethod === 'DELETE') return 'channel:manage'
            if (
                detail.length === 4 &&
                nonInteractiveConnectProviders.has(detail[2] ?? '') &&
                (detail[3] === 'connect' || detail[3] === 'squads') &&
                normalizedMethod === 'POST'
            ) {
                return 'channel:manage'
            }
            return null
        }

        if (detail.length === 2 && detail[1] === 'profile') {
            return normalizedMethod === 'GET' ? 'project:read' : null
        }
        if (detail.length === 3 && detail[1] === 'profile' && detail[2] === 'upgrade') {
            return normalizedMethod === 'POST' ? 'channel:manage' : null
        }
        if (detail.length === 2 && detail[1] === 'profile-drafts') {
            return normalizedMethod === 'POST' ? 'channel:manage' : null
        }
        if (
            detail.length === 4 &&
            detail[1] === 'profile-drafts' &&
            ['preview', 'activate'].includes(detail[3] ?? '') &&
            normalizedMethod === 'POST'
        ) {
            return 'channel:manage'
        }

        if (detail.length === 1 && ['PATCH', 'DELETE'].includes(normalizedMethod)) {
            return 'channel:manage'
        }
        if (
            detail.length === 2 &&
            ['archive', 'restore'].includes(detail[1] ?? '') &&
            normalizedMethod === 'POST'
        ) {
            return 'channel:manage'
        }
        return null
    }

    if (resource === 'channel-occupancy' && detail.length === 0 && normalizedMethod === 'GET') {
        return 'project:read'
    }

    // The audit history is project data: reading it needs no more than reading the project,
    // and the route caps one page at 100 events (ADR: audit reads are bounded).
    if (resource === 'audit-events' && detail.length === 0 && normalizedMethod === 'GET') {
        return 'project:read'
    }

    // The named activity feed is the same bounded audit read, enriched.
    if (resource === 'activity' && detail.length === 0 && normalizedMethod === 'GET') {
        return 'project:read'
    }

    // Ideas: reading the backlog is project data; capturing one manages posts.
    if (resource === 'ideas' && detail.length === 0) {
        if (normalizedMethod === 'GET') return 'project:read'
        return normalizedMethod === 'POST' ? 'publication:draft' : null
    }

    if (resource === 'publishers' && detail.length === 0 && normalizedMethod === 'GET') {
        return 'project:read'
    }

    if (resource === 'publication-composer-draft' && detail.length === 0) {
        if (normalizedMethod === 'GET') return 'project:read'
        return ['PUT', 'DELETE'].includes(normalizedMethod) ? 'publication:draft' : null
    }

    if (resource === 'posts') {
        if (detail.length === 2 && detail[1] === 'composition' && normalizedMethod === 'PUT')
            return 'publication:draft'
        if (detail.length === 0 && normalizedMethod === 'POST') return 'publication:draft'
        if (detail.length === 1 && detail[0] === 'import-csv' && normalizedMethod === 'POST')
            return 'publication:draft'
        if (
            detail.length === 2 &&
            detail[0] === 'import' &&
            detail[1] === 'template.csv' &&
            normalizedMethod === 'GET'
        )
            return 'project:read'
        if (detail.length === 1 && normalizedMethod === 'GET') return 'project:read'
        if (detail.length === 1 && normalizedMethod === 'PATCH') return 'publication:draft'
        if (detail.length === 2 && detail[1] === 'destinations' && normalizedMethod === 'POST')
            return 'publication:draft'
        if (detail.length === 2 && detail[1] === 'pending-quotes') {
            if (normalizedMethod === 'GET') return 'project:read'
            return normalizedMethod === 'POST' ? 'publication:draft' : null
        }
        // Comment threads: reading is project data; writing (including
        // deleting your own comment) is publication management.
        if (detail.length === 2 && detail[1] === 'comments') {
            if (normalizedMethod === 'GET') return 'project:read'
            return normalizedMethod === 'POST' ? 'publication:draft' : null
        }
        if (detail.length === 3 && detail[1] === 'comments') {
            return ['PATCH', 'DELETE'].includes(normalizedMethod) ? 'publication:draft' : null
        }
        if (
            detail.length === 4 &&
            detail[1] === 'comments' &&
            detail[3] === 'resolution' &&
            normalizedMethod === 'POST'
        ) {
            return 'publication:draft'
        }
        // Assignment is post management under the same capability.
        if (detail.length === 2 && detail[1] === 'assignee' && normalizedMethod === 'PUT') {
            return 'publication:draft'
        }
        // Campaign assignment on a post follows the same ceiling; reading is project data.
        if (detail.length === 2 && detail[1] === 'marketing') {
            if (normalizedMethod === 'GET') return 'project:read'
            return normalizedMethod === 'PATCH' ? 'publication:draft' : null
        }
        if (detail.length === 3 && detail[1] === 'pending-quotes' && normalizedMethod === 'DELETE')
            return 'publication:draft'
        if (detail.length === 2 && detail[1] === 'duplicate' && normalizedMethod === 'POST')
            return 'publication:draft'
        if (detail.length === 2 && detail[1] === 'cancel' && normalizedMethod === 'POST')
            return 'publication:dispatch'
        // Moving to the trash and restoring are recoverable; deleting forever has its own capability (ADR-107).
        if (detail.length === 1 && normalizedMethod === 'DELETE') return 'publication:delete'
        if (detail.length === 2 && detail[1] === 'restore' && normalizedMethod === 'POST')
            return 'publication:delete'
        if (detail.length === 2 && detail[1] === 'purge' && normalizedMethod === 'POST')
            return 'publication:permanently_delete'
        return null
    }

    if (resource === 'trash') {
        return detail.length === 1 && detail[0] === 'posts' && normalizedMethod === 'GET'
            ? 'project:read'
            : null
    }

    if (resource === 'policy') {
        if (detail.length !== 0) return null
        if (normalizedMethod === 'GET') return 'project:read'
        return normalizedMethod === 'PUT' ? 'project:access_manage' : null
    }

    if (resource === 'publications') {
        if (
            detail.length === 2 &&
            (detail[1] === 'edit-remote' ||
                detail[1] === 'pin-remote' ||
                detail[1] === 'engagement-remote' ||
                detail[1] === 'platform-review')
        ) {
            if (normalizedMethod === 'GET') return 'project:read'
            return normalizedMethod === 'POST' ? 'publication:dispatch' : null
        }
        if (detail.length === 2 && detail[1] === 'remove-remote' && normalizedMethod === 'POST')
            return 'publication:remove_remote'
        if (detail.length === 2 && detail[1] === 'move' && normalizedMethod === 'POST')
            return 'publication:manage'
        if (detail.length === 2 && detail[1] === 'cadence' && normalizedMethod === 'GET')
            return 'project:read'
        if (detail.length === 2 && detail[1] === 'recurrence' && normalizedMethod === 'PUT')
            return 'publication:manage'
        if (detail.length === 2 && detail[1] === 'cadence-override' && normalizedMethod === 'POST')
            return 'publication:dispatch'
        if (detail.length === 2 && detail[1] === 'comments') {
            return normalizedMethod === 'GET' ? 'project:read' : null
        }
        if (
            detail.length === 3 &&
            detail[1] === 'comments' &&
            detail[2] === 'refresh' &&
            normalizedMethod === 'POST'
        ) {
            return 'publication:manage'
        }
        if (detail.length === 3 && detail[1] === 'comments' && detail[2] === 'replies') {
            if (normalizedMethod === 'GET') return 'project:read'
            return normalizedMethod === 'POST' ? 'publication:dispatch' : null
        }
        if (detail.length === 2 && detail[1] === 'first-comment') {
            if (normalizedMethod === 'GET') return 'project:read'
            return normalizedMethod === 'PUT' ? 'publication:dispatch' : null
        }
        if (
            detail.length === 3 &&
            detail[1] === 'first-comment' &&
            detail[2] === 'cancel' &&
            normalizedMethod === 'POST'
        )
            return 'publication:dispatch'

        if (detail.length === 0 && normalizedMethod === 'GET') return 'project:read'
        if (detail.length === 1 && detail[0] === 'due' && normalizedMethod === 'GET') {
            return 'project:read'
        }
        if (detail.length === 1 && detail[0] === 'export.csv' && normalizedMethod === 'GET') {
            return 'project:read'
        }
        if (
            detail.length === 1 &&
            detail[0] === 'approval-requests' &&
            normalizedMethod === 'GET'
        ) {
            return 'project:read'
        }
        if (
            detail.length === 2 &&
            detail[1] === 'approval-request' &&
            normalizedMethod === 'POST'
        ) {
            return 'publication:manage'
        }
        if (
            detail.length === 3 &&
            detail[1] === 'approval-request' &&
            ['approve', 'reject'].includes(detail[2] ?? '') &&
            normalizedMethod === 'POST'
        ) {
            return 'publication:approve'
        }
        // Sharing a post with an outside reviewer only records the reviewer's
        // feedback on the post; it never decides a team approval request, so
        // creating a link sits inside the editing ceiling, not the approve one.
        // Revoking only withdraws a share and stays inside the editing ceiling.
        if (detail[1] === 'review-links') {
            if (detail.length === 2 && normalizedMethod === 'GET') return 'project:read'
            if (detail.length === 2 && normalizedMethod === 'POST') return 'publication:manage'
            if (detail.length === 3 && normalizedMethod === 'DELETE') return 'publication:manage'
            return null
        }
        if (
            detail.length === 1 &&
            ['schedule', 'cancel', 'bulk-edit'].includes(detail[0] ?? '') &&
            normalizedMethod === 'PATCH'
        ) {
            return 'publication:dispatch'
        }
        // Restoring a cancelled publication only makes a draft again.
        if (detail.length === 1 && detail[0] === 'restore' && normalizedMethod === 'PATCH')
            return 'publication:draft'
        if (detail.length === 1 && normalizedMethod === 'DELETE') return 'publication:draft'
        if (detail[1] === 'tags' && detail.length === 2) {
            if (normalizedMethod === 'GET') return 'project:read'
            return normalizedMethod === 'PUT' ? 'publication:draft' : null
        }
        if (
            detail.length === 3 &&
            detail[1] === 'draft' &&
            detail[2] === 'adoptions' &&
            normalizedMethod === 'GET'
        )
            return 'project:read'
        if (
            detail.length === 2 &&
            ['editor', 'destination'].includes(detail[1] ?? '') &&
            normalizedMethod === 'GET'
        ) {
            return 'project:read'
        }
        if (detail.length === 2 && detail[1] === 'duplicate' && normalizedMethod === 'POST') {
            return 'publication:draft'
        }
        if (detail[1] === 'draft' && detail.length === 2 && normalizedMethod === 'PATCH') {
            return 'publication:draft'
        }
        if (detail[1] === 'draft' && detail.length === 3 && normalizedMethod === 'POST') {
            if (['rebase', 'adopt-profile', 'assess-adoption'].includes(detail[2] ?? ''))
                return 'publication:draft'
            if (detail[2] === 'promote') return 'publication:dispatch'
        }
        if (
            detail.length === 2 &&
            ['retry', 'reconcile', 'confirm-destination'].includes(detail[1] ?? '') &&
            normalizedMethod === 'POST'
        ) {
            return 'publication:dispatch'
        }
        // It sends nothing: it records what a person published by hand (SPEC-031).
        if (detail.length === 2 && detail[1] === 'publish' && normalizedMethod === 'POST')
            return 'publication:record'
        // Undoing that record is the same authority as making it.
        if (
            detail.length === 3 &&
            detail[1] === 'publish' &&
            detail[2] === 'undo' &&
            normalizedMethod === 'POST'
        ) {
            return 'publication:record'
        }
        return null
    }

    // Marketing tools (opt-in per project): the mode switch is a project
    // setting, campaign edits are publication management, reads are project
    // data. The utm preview is read-shaped, so it stays on the read grant.
    if (resource === 'marketing') {
        if (detail.length === 0 && normalizedMethod === 'GET') return 'project:read'
        if (detail.length === 0 && normalizedMethod === 'PATCH') return 'project:manage'
        return null
    }
    if (resource === 'campaigns') {
        if (detail.length === 0) {
            if (normalizedMethod === 'GET') return 'project:read'
            return normalizedMethod === 'POST' ? 'publication:draft' : null
        }
        if (detail.length === 1 && ['PATCH', 'DELETE'].includes(normalizedMethod))
            return 'publication:draft'
        return null
    }
    if (resource === 'utm-preview') {
        return detail.length === 0 && normalizedMethod === 'POST' ? 'project:read' : null
    }

    if (resource === 'analytics') {
        if (detail.length === 0 && normalizedMethod === 'GET') return 'project:read'
        if (detail.length === 1 && detail[0] === 'top-publications' && normalizedMethod === 'GET')
            return 'project:read'
        if (detail.length === 1 && detail[0] === 'export.csv' && normalizedMethod === 'GET')
            return 'project:read'
        if (detail.length === 1 && detail[0] === 'engagement' && normalizedMethod === 'GET')
            return 'project:read'
        if (
            (detail.length === 2 || (detail.length === 3 && detail[2] === 'latest')) &&
            detail[0] === 'provider' &&
            providerAnalyticsIds.has(detail[1] ?? '') &&
            normalizedMethod === 'GET'
        ) {
            return 'project:read'
        }
        if (
            detail.length === 3 &&
            detail[0] === 'provider' &&
            providerAnalyticsIds.has(detail[1] ?? '') &&
            detail[2] === 'collect' &&
            normalizedMethod === 'POST'
        ) {
            return 'analytics:refresh'
        }
        return null
    }

    if (resource === 'inbox') {
        return detail.length === 0 && normalizedMethod === 'GET' ? 'project:read' : null
    }

    // The project-qualified inbox a key limited to some projects can use.
    if (resource === 'notifications') {
        if (detail.length === 0 && normalizedMethod === 'GET') return 'notifications:read'
        if (
            detail.length === 2 &&
            (detail[1] === 'read' || detail[1] === 'archive') &&
            normalizedMethod === 'POST'
        ) {
            return 'notifications:write'
        }
        return null
    }

    if (resource === 'notification-preferences') {
        if (detail.length === 0 && normalizedMethod === 'GET') return 'notifications:read'
        if (detail.length === 1 && normalizedMethod === 'PATCH') return 'notifications:write'
        return null
    }

    if (resource === 'media') {
        if (detail.length === 2 && detail[1] === 'permanent' && normalizedMethod === 'POST') {
            return 'media:permanently_delete'
        }
        if (detail.length === 0 && normalizedMethod === 'GET') return 'project:read'
        if (
            detail.length === 1 &&
            ['upload-policy', 'sources'].includes(detail[0] ?? '') &&
            normalizedMethod === 'GET'
        ) {
            return 'project:read'
        }
        if (detail[0] === 'uploads') {
            if (detail.length === 1 && normalizedMethod === 'POST') return 'media:manage'
            if (detail.length === 2 && normalizedMethod === 'PUT') return 'media:manage'
            if (detail.length === 3 && detail[2] === 'finalize' && normalizedMethod === 'POST') {
                return 'media:manage'
            }
            return null
        }
        if (
            detail.length === 2 &&
            detail[0] === 'imports' &&
            detail[1] === 'url' &&
            normalizedMethod === 'POST'
        ) {
            return 'media:manage'
        }
        if (
            detail.length === 3 &&
            detail[0] === 'imports' &&
            detail[1] === 'google-drive' &&
            normalizedMethod === 'GET'
        ) {
            return 'project:read'
        }
        if (
            detail.length === 3 &&
            detail[0] === 'imports' &&
            detail[1] === 'google-drive' &&
            detail[2] === 'authorize' &&
            normalizedMethod === 'POST'
        ) {
            return 'media:manage'
        }
        if (detail.length === 1 && detail[0] === 'deletion-requests') {
            return normalizedMethod === 'POST' ? 'media:manage' : null
        }
        if (detail.length === 1 && detail[0] === 'retention') {
            if (normalizedMethod === 'GET') return 'project:read'
            return normalizedMethod === 'PUT' ? 'media:manage' : null
        }
        if (detail.length === 1) {
            if (normalizedMethod === 'GET') return 'project:read'
            if (normalizedMethod === 'DELETE') return 'media:manage'
            return null
        }
        if (detail.length === 2 && ['usage', 'content'].includes(detail[1] ?? '')) {
            return normalizedMethod === 'GET' ? 'project:read' : null
        }
        if (detail.length === 2 && detail[1] === 'restore') {
            return normalizedMethod === 'POST' ? 'media:manage' : null
        }
        if (detail.length === 2 && detail[1] === 'retention') {
            if (normalizedMethod === 'GET') return 'project:read'
            return normalizedMethod === 'PUT' ? 'media:manage' : null
        }
        return null
    }

    if (resource === 'image-designs') {
        if (detail.length <= 1 && normalizedMethod === 'GET') return 'project:read'
        if (
            detail.length === 2 &&
            ['preview', 'picture', 'file'].includes(detail[1] ?? '') &&
            normalizedMethod === 'GET'
        )
            return 'project:read'
        if (detail.length === 0) return normalizedMethod === 'POST' ? 'media:manage' : null
        if (detail.length === 1 && ['compose', 'file'].includes(detail[0] ?? ''))
            return normalizedMethod === 'POST' ? 'media:manage' : null
        if (detail.length === 2 && ['changes', 'undo', 'export'].includes(detail[1] ?? ''))
            return normalizedMethod === 'POST' ? 'media:manage' : null
        return detail.length === 1 && ['PATCH', 'DELETE'].includes(normalizedMethod)
            ? 'media:manage'
            : null
    }

    if (resource === 'category') {
        return normalizedMethod === 'PATCH' ? 'publication:draft' : null
    }

    if (resource === 'tags') {
        if (detail.length === 0 && normalizedMethod === 'GET') return 'project:read'
        if (detail.length === 0 && normalizedMethod === 'POST') return 'publication:draft'
        if (detail.length === 1 && normalizedMethod === 'PATCH') return 'publication:draft'
        if (
            detail.length === 2 &&
            ['archive', 'restore'].includes(detail[1] ?? '') &&
            normalizedMethod === 'POST'
        ) {
            return 'publication:draft'
        }
        return null
    }

    // Project browser sessions (SPEC-022 PR 2): a key may read state and sign
    // out, never frames or control. The stream socket stays session-only.
    // Tab records (SPEC-022 PR 3) add read and write on the project strip;
    // conversation strips follow the same capabilities under the assistant
    // resource above.
    if (resource === 'browser') {
        // A key reads state and acts on the page, and never receives a frame
        // or takes control: the stream and the control routes are absent from
        // this list on purpose, so a key is refused on the socket itself.
        if (detail.length === 0 && normalizedMethod === 'GET') return 'browser:read'
        if (detail.length === 1 && detail[0] === 'tabs') {
            if (normalizedMethod === 'GET') return 'browser:read'
            if (normalizedMethod === 'POST') return 'browser:write'
        }
        if (detail.length === 2 && detail[0] === 'tabs' && normalizedMethod === 'DELETE')
            return 'browser:write'
        if (
            detail.length === 3 &&
            detail[0] === 'tabs' &&
            detail[2] === 'activate' &&
            normalizedMethod === 'POST'
        )
            return 'browser:write'
        if (
            detail.length === 3 &&
            detail[0] === 'sessions' &&
            detail[2] === 'clear' &&
            normalizedMethod === 'POST'
        )
            return 'browser:manage'
        // Starting and cancelling a start, plus the toolbar actions: a key
        // drives the page but never watches it.
        if (detail.length === 1 && detail[0] === 'sessions' && normalizedMethod === 'POST')
            return 'browser:write'
        if (
            detail.length === 3 &&
            detail[0] === 'sessions' &&
            detail[1] === 'queue' &&
            detail[2] === 'cancel' &&
            normalizedMethod === 'POST'
        )
            return 'browser:write'
        if (
            detail.length === 3 &&
            detail[0] === 'sessions' &&
            detail[1] === 'queue' &&
            normalizedMethod === 'GET'
        )
            return 'browser:read'
        if (detail.length === 1 && detail[0] === 'navigate' && normalizedMethod === 'POST')
            return 'browser:write'
        if (detail.length === 2 && detail[0] === 'history' && normalizedMethod === 'POST')
            return 'browser:write'
        if (detail.length === 1 && detail[0] === 'reload' && normalizedMethod === 'POST')
            return 'browser:write'
        return null
    }

    if (resource === 'webhooks') {
        if (detail.length === 0 && (normalizedMethod === 'GET' || normalizedMethod === 'POST')) {
            return 'webhook:manage'
        }
        if (
            detail.length === 1 &&
            (normalizedMethod === 'GET' ||
                normalizedMethod === 'PATCH' ||
                normalizedMethod === 'DELETE')
        ) {
            return 'webhook:manage'
        }
        if (detail.length === 2 && detail[1] === 'deliveries' && normalizedMethod === 'GET') {
            return 'webhook:manage'
        }
        if (
            detail.length === 2 &&
            ['pause', 'resume', 'rotate-secret', 'test'].includes(detail[1] ?? '') &&
            normalizedMethod === 'POST'
        ) {
            return 'webhook:manage'
        }
        if (
            detail.length === 4 &&
            detail[1] === 'deliveries' &&
            detail[3] === 'redeliver' &&
            normalizedMethod === 'POST'
        ) {
            return 'webhook:manage'
        }
        return null
    }

    return null
}

export function canApiKeyAccessRequest(
    method: string,
    requestPath: string,
    permissions: PostdotApiKeyPermissions,
    projectIds: readonly string[] | null = null
): boolean {
    const required = requiredApiKeyCapability(method, requestPath)
    if (required === null) return false

    if (projectIds !== null) {
        const segments = requestPath.split('?')[0]?.split('/').filter(Boolean) ?? []
        // A project-restricted key uses the project-qualified conversation route. The path names
        // the one project the key may read, and the route applies the key's ceiling again.
        const projectQualifiedConversation =
            capabilityStatements[required][0] === 'conversation' &&
            segments[0] === 'api' &&
            segments[1] === 'projects' &&
            segments[3] === 'assistant'
        // A key limited to some projects reads the inbox of those projects only: the
        // personal inbox and its preferences answer for every project the owner can read.
        const projectQualifiedNotifications =
            capabilityStatements[required][0] === 'notifications' &&
            segments[0] === 'api' &&
            segments[1] === 'projects' &&
            (segments[3] === 'notifications' || segments[3] === 'notification-preferences')
        if (
            !projectQualifiedConversation &&
            !projectQualifiedNotifications &&
            (required === 'instance:admin' ||
                required === 'workspace:manage' ||
                capabilityStatements[required][0] === 'conversation' ||
                capabilityStatements[required][0] === 'notifications')
        )
            return false
        if (segments[0] === 'api' && segments[1] === 'workspaces' && segments.length >= 3) {
            if (segments.length === 3 || segments[3] === 'lifecycle' || segments[3] === 'teams') {
                return false
            }
        }
    }

    return apiKeyHasCapability(permissions, required)
}

/** What an agent is told when a right is missing: which one, and who can give it. */
export function missingCapabilityMessage(capability: PostdotApiKeyCapability | null): string {
    return capability === null
        ? 'No API key can do this: a person does it signed in to Postdot'
        : `This API key does not have the right ${capability}. Its owner can add it in Settings, API keys`
}

export function missingCapabilityResponse(capability: PostdotApiKeyCapability) {
    return {
        error: {
            code: 'insufficient_api_key_permissions',
            message: missingCapabilityMessage(capability),
        },
    }
}

/** Why a request with this key was refused before its handler ran. */
export function explainApiKeyRefusal(
    method: string,
    requestPath: string,
    permissions: PostdotApiKeyPermissions
): string {
    const required = requiredApiKeyCapability(method, requestPath)
    return required !== null && apiKeyHasCapability(permissions, required)
        ? 'This API key is limited to some projects, and this needs a key for all projects'
        : missingCapabilityMessage(required)
}
