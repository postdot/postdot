import { requireTimestamp } from '@postdot/core'

import type { DatabaseHandle } from './client'

export type InstallationUpgradeStepResult<T> =
    | { readonly kind: 'completed'; readonly value: T }
    | { readonly kind: 'skipped' }

/**
 * Runs a pending one-time upgrade step that a migration recorded. The step and
 * its completion marker commit together: concurrent servers wait on the marker
 * row and skip the step once another server completed it, and a failed step
 * stays pending for the next start. Steps a migration never recorded are
 * skipped.
 */
export async function runInstallationUpgradeStep<T>(
    database: DatabaseHandle,
    stepId: string,
    step: () => Promise<T>,
    now: () => number = Date.now
): Promise<InstallationUpgradeStepResult<T>> {
    const complete = database.sql.statement<
        { readonly changes: number },
        [completedAt: number, id: string]
    >(`
        update installation_upgrade_steps
        set completed_at = ?1
        where id = ?2
          and completed_at is null
    `)
    return database.sql.transaction(async () => {
        const claimed = await complete.run(requireTimestamp(now(), 'now'), stepId)
        if (claimed.changes !== 1) return { kind: 'skipped' }
        return { kind: 'completed', value: await step() }
    }, 'immediate')
}
