import {
    labsFeatures,
    type LabsFeatureContext,
    type LabsFeatureDefinition,
    type LabsFeatureId,
    type LabsFeatureState,
} from '@postdot/core'

import type { DatabaseHandle } from './client'

export interface LabsFeatureToggleInput {
    /** Any identifier: unregistered ones are refused with UnknownLabsFeatureError. */
    readonly id: string
    readonly enabled: boolean
}

export interface InstallationLabsSettingsStore {
    /** Lists every registered Labs feature with its effective enabled state. */
    list(context?: LabsFeatureContext): Promise<readonly LabsFeatureState[]>
    /**
     * Returns true when a registered Labs feature is enabled in the given context; any other
     * identifier is false. Server code checks features through the typed gate in the API.
     */
    isEnabled(featureId: string, context?: LabsFeatureContext): Promise<boolean>
    /** Returns sorted identifiers of all registered Labs features enabled in the given context. */
    enabledFeatureIds(context?: LabsFeatureContext): Promise<readonly string[]>
    /** Saves one or more installation-wide feature switches and returns the full updated list. */
    write(updates: readonly LabsFeatureToggleInput[]): Promise<readonly LabsFeatureState[]>
}

export class UnknownLabsFeatureError extends Error {
    readonly featureId: string

    constructor(featureId: string) {
        super(`Unknown Labs feature "${featureId}"`)
        this.name = 'UnknownLabsFeatureError'
        this.featureId = featureId
    }
}

export interface CreateInstallationLabsSettingsStoreOptions {
    readonly now?: () => number
    /** Feature registry to serve; defaults to the application-wide `labsFeatures` registry. */
    readonly features?: readonly LabsFeatureDefinition[]
    /**
     * Optional feature identifiers seeded from environment variables.
     * Used only when no saved row exists yet for a feature; saved runtime toggles always win.
     */
    readonly initialEnabledFeatures?: readonly string[]
}

const installationScopeType = 'installation'
const installationScopeId = 'default'

/**
 * Labs switches are runtime configuration: Studio, the API, MCP and the CLI toggle them without
 * a redeploy, and environment variables only seed initial values until an administrator saves a
 * switch. Experimental features ship disabled by default.
 */
export function createInstallationLabsSettingsStore(
    database: DatabaseHandle,
    options: CreateInstallationLabsSettingsStoreOptions = {}
): InstallationLabsSettingsStore {
    const now = options.now ?? Date.now
    const registry = options.features ?? labsFeatures
    const registryById = new Map<string, LabsFeatureDefinition>()
    for (const feature of registry) {
        if (registryById.has(feature.id)) {
            throw new Error(`Duplicate Labs feature id "${feature.id}"`)
        }
        registryById.set(feature.id, feature)
    }
    const seededEnabled = new Set(
        (options.initialEnabledFeatures ?? []).filter(id => registryById.has(id))
    )

    const sql = database.sql
    const readAllStatement = sql.statement<
        { readonly featureId: string; readonly enabled: number; readonly updatedAt: number },
        [scopeType: string, scopeId: string]
    >(`
        select feature_id as "featureId",
               enabled,
               updated_at as "updatedAt"
        from installation_labs_settings
        where scope_type = ?1
          and scope_id = ?2
    `)
    const readOneStatement = sql.statement<
        { readonly enabled: number },
        [featureId: string, scopeType: string, scopeId: string]
    >(`
        select enabled
        from installation_labs_settings
        where feature_id = ?1
          and scope_type = ?2
          and scope_id = ?3
    `)
    const upsertStatement = sql.statement<
        void,
        [featureId: string, scopeType: string, scopeId: string, enabled: number, updatedAt: number]
    >(`
        insert into installation_labs_settings (feature_id, scope_type, scope_id, enabled, updated_at)
        values (?1, ?2, ?3, ?4, ?5)
        on conflict (feature_id, scope_type, scope_id) do update set
            enabled = excluded.enabled,
            updated_at = excluded.updated_at
    `)

    async function list(_context?: LabsFeatureContext): Promise<readonly LabsFeatureState[]> {
        if (registry.length === 0) return []
        const rows = await readAllStatement.all(installationScopeType, installationScopeId)
        const saved = new Map(rows.map(row => [row.featureId, row]))
        return registry.map(feature => {
            const row = saved.get(feature.id)
            if (row === undefined) {
                return {
                    ...feature,
                    enabled: seededEnabled.has(feature.id),
                    scope: 'installation',
                    updatedAt: null,
                }
            }
            return {
                ...feature,
                enabled: Number(row.enabled) === 1,
                scope: 'installation',
                updatedAt: Number(row.updatedAt),
            }
        })
    }

    async function isEnabled(
        featureId: LabsFeatureId,
        _context?: LabsFeatureContext
    ): Promise<boolean> {
        if (!registryById.has(featureId)) return false
        const row = await readOneStatement.get(
            featureId,
            installationScopeType,
            installationScopeId
        )
        if (row === null) return seededEnabled.has(featureId)
        return Number(row.enabled) === 1
    }

    async function enabledFeatureIds(context?: LabsFeatureContext): Promise<readonly string[]> {
        const states = await list(context)
        return states
            .filter(feature => feature.enabled)
            .map(feature => feature.id)
            .toSorted()
    }

    async function write(
        updates: readonly LabsFeatureToggleInput[]
    ): Promise<readonly LabsFeatureState[]> {
        for (const update of updates) {
            if (!registryById.has(update.id)) {
                throw new UnknownLabsFeatureError(update.id)
            }
        }
        if (updates.length > 0) {
            const updatedAt = now()
            await sql.transaction(async () => {
                for (const update of updates) {
                    await upsertStatement.run(
                        update.id,
                        installationScopeType,
                        installationScopeId,
                        update.enabled ? 1 : 0,
                        updatedAt
                    )
                    if (update.id === 'shared-assistant-conversations' && !update.enabled) {
                        await sql
                            .statement(
                                `update assistant_shared_approvals set state = 'expired', decided_at = ?
                             where state in ('pending', 'allowed')`
                            )
                            .run(updatedAt)
                    }
                }
            })
        }
        return list()
    }

    return {
        list,
        isEnabled,
        enabledFeatureIds,
        write,
    }
}
