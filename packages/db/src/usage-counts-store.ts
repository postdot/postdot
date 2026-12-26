import type { DatabaseHandle } from './client'

export interface UsageCounts {
    readonly projects: number
    readonly members: number
    readonly publicationsPerWeek: number
    /** Distinct platform kinds in use; which platforms stays on the installation (SPEC-024). */
    readonly platformKinds: number
}

export interface UsageCountsStore {
    readCounts(now: number): Promise<UsageCounts>
}

const weekMs = 7 * 24 * 60 * 60 * 1000

function platformOfProfileJson(
    profileJson: string,
    knownPlatformKinds: ReadonlySet<string>
): string {
    try {
        const parsed: unknown = JSON.parse(profileJson)
        if (typeof parsed !== 'object' || parsed === null) return 'manual'
        const execution = (parsed as { readonly execution?: unknown }).execution
        if (typeof execution !== 'object' || execution === null) return 'manual'
        const { kind, contractId } = execution as {
            readonly kind?: unknown
            readonly contractId?: unknown
        }
        if (kind === 'built_in' && typeof contractId === 'string' && contractId !== '') {
            return knownPlatformKinds.has(contractId) ? contractId : 'other'
        }
        if (kind === 'manual') return 'manual'
        return 'custom'
    } catch {
        return 'manual'
    }
}

/**
 * Raw counts behind the weekly usage telemetry. Only the numbers leave this store; the API
 * layer buckets them before anything is built or sent (SPEC-024), so project and
 * channel names never enter the pulse path. The caller supplies the built-in
 * contract ids it ships, so this shared module names no provider (ADR-091);
 * any other built-in contract buckets as `other`.
 */
export function createUsageCountsStore(
    database: DatabaseHandle,
    knownPlatformKinds: ReadonlySet<string>
): UsageCountsStore {
    const sql = database.sql
    const projectsStatement = sql.statement<{ readonly n: number }, []>(`
        select count(*) as n from projects
    `)
    const membersStatement = sql.statement<{ readonly n: number }, []>(`
        select count(*) as n from "user"
    `)
    const publicationsStatement = sql.statement<{ readonly n: number }, [number]>(`
        select count(*) as n from publications
        where published_at is not null and published_at >= ?1 and imported_at is null
    `)
    const channelProfilesStatement = sql.statement<{ readonly profileJson: string }, []>(`
        select versions.profile_json as "profileJson"
        from channels
        join channel_profile_versions as versions
          on versions.workspace_id = channels.workspace_id
         and versions.channel_id = channels.id
         and versions.state = 'active'
        where channels.state = 'active'
    `)

    return {
        async readCounts(now: number): Promise<UsageCounts> {
            const [projects, members, publications, profiles] = await Promise.all([
                projectsStatement.get(),
                membersStatement.get(),
                publicationsStatement.get(now - weekMs),
                channelProfilesStatement.all(),
            ])
            const platformKinds = new Set<string>()
            for (const row of profiles) {
                platformKinds.add(platformOfProfileJson(row.profileJson, knownPlatformKinds))
            }
            return {
                projects: Number(projects?.n ?? 0),
                members: Number(members?.n ?? 0),
                publicationsPerWeek: Number(publications?.n ?? 0),
                platformKinds: platformKinds.size,
            }
        },
    }
}
