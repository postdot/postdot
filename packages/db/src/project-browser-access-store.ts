import {
    defaultProjectBrowserAccessLevel,
    isProjectBrowserAccessLevel,
    type ProjectBrowserAccessLevel,
} from '@postdot/core'

import type { DatabaseHandle } from './client'

export interface ProjectBrowserAccessStore {
    /** The level in force: a saved value when one exists, otherwise the seeded default. */
    read(): Promise<ProjectBrowserAccessLevel>
    /** Saves the level; the saved value always wins over the environment seed. */
    write(level: ProjectBrowserAccessLevel): Promise<ProjectBrowserAccessLevel>
}

export interface CreateProjectBrowserAccessStoreOptions {
    readonly now?: () => number
    /**
     * Value seeded from the environment. Used only until an administrator saves
     * one, so a deployment can start at `owners` without a first Studio visit.
     */
    readonly initial?: ProjectBrowserAccessLevel
}

const installationScopeType = 'installation'
const installationScopeId = 'default'

/**
 * Who may open a project's browser (SPEC-022 PR 5). One enumerated installation
 * setting, never a per-project matrix: an owner narrows it when a project's
 * login must not be shared with editors.
 */
export function createProjectBrowserAccessStore(
    database: DatabaseHandle,
    options: CreateProjectBrowserAccessStoreOptions = {}
): ProjectBrowserAccessStore {
    const now = options.now ?? Date.now
    const sql = database.sql
    const readStatement = sql.statement<
        { readonly access: string },
        [scopeType: string, scopeId: string]
    >(`
        select access
        from installation_browser_access
        where scope_type = ?1
          and scope_id = ?2
    `)
    const upsertStatement = sql.statement<
        void,
        [scopeType: string, scopeId: string, access: string, updatedAt: number]
    >(`
        insert into installation_browser_access (scope_type, scope_id, access, updated_at)
        values (?1, ?2, ?3, ?4)
        on conflict (scope_type, scope_id) do update set
            access = excluded.access,
            updated_at = excluded.updated_at
    `)

    async function read(): Promise<ProjectBrowserAccessLevel> {
        const row = await readStatement.get(installationScopeType, installationScopeId)
        if (row === null) return options.initial ?? defaultProjectBrowserAccessLevel
        return isProjectBrowserAccessLevel(row.access)
            ? row.access
            : defaultProjectBrowserAccessLevel
    }

    async function write(level: ProjectBrowserAccessLevel): Promise<ProjectBrowserAccessLevel> {
        await upsertStatement.run(installationScopeType, installationScopeId, level, now())
        return level
    }

    return { read, write }
}
