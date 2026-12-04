import { requireTimestamp } from '@postdot/core'

import type { DatabaseHandle } from './client'

export type InstallationUpgradeStepResult<T> =
    | { readonly kind: 'completed'; readonly value: T }
    | { readonly kind: 'skipped' }

/**
 * Runs a one-time upgrade step unless an earlier start completed it. The step
 * and its completion row commit together: concurrent servers wait on the row's
 * key and skip the step once another server completed it, and a failed step
 * leaves no row, so the next start runs it again.
 */
export async function runInstallationUpgradeStep<T>(
    database: DatabaseHandle,
    stepId: string,
    step: () => Promise<T>,
    now: () => number = Date.now
): Promise<InstallationUpgradeStepResult<T>> {
    const complete = database.sql.statement<
        { readonly changes: number },
        [id: string, completedAt: number]
    >(`
        insert into installation_upgrade_steps (id, completed_at)
        values (?1, ?2)
        on conflict (id) do nothing
    `)
    return database.sql.transaction(async () => {
        const claimed = await complete.run(stepId, requireTimestamp(now(), 'now'))
        if (claimed.changes !== 1) return { kind: 'skipped' }
        return { kind: 'completed', value: await step() }
    }, 'immediate')
}
