import {
    isPermissionChoice,
    isPermissionFamily,
    type PermissionChoice,
    type PermissionFamily,
} from '@postdot/core/assistant-permissions'

import { defineTransaction, type DatabaseHandle } from './client'

export interface SavedPermission {
    readonly choice: PermissionChoice
    readonly chosenAt: number
}

export type SavedPermissions = Partial<Readonly<Record<PermissionFamily, SavedPermission>>>

/** What a person chose, project by project. It says nothing of what they may do there. */
export function createAssistantPermissionStore(
    database: DatabaseHandle,
    now: () => number = Date.now,
    /** Who the permissions are given to: the Assistant of the person, or one of their dots. */
    holder = 'assistant'
) {
    const { sql } = database
    const readProject = sql.statement<
        { family: string; choice: string; chosenAt: number },
        [string, string, string]
    >(
        `select family, choice, chosen_at as "chosenAt" from assistant_permissions
         where user_id = ? and project_id = ? and holder = ?`
    )
    // An older answer never replaces a newer choice.
    const save = sql.statement<
        { family: string },
        [string, string, string, string, PermissionChoice, number]
    >(
        `insert into assistant_permissions (user_id, project_id, holder, family, choice, chosen_at)
         values (?, ?, ?, ?, ?, ?)
         on conflict (user_id, project_id, holder, family)
         do update set choice = excluded.choice, chosen_at = excluded.chosen_at
         where assistant_permissions.chosen_at <= excluded.chosen_at
         returning family`
    )
    const forget = sql.statement<unknown, [string, string, string, string]>(
        `delete from assistant_permissions
         where user_id = ? and project_id = ? and holder = ? and family = ?`
    )

    async function read(userId: string, projectId: string): Promise<SavedPermissions> {
        const saved: Partial<Record<PermissionFamily, SavedPermission>> = {}
        for (const row of await readProject.all(userId, projectId, holder))
            if (isPermissionFamily(row.family) && isPermissionChoice(row.choice))
                saved[row.family] = { choice: row.choice, chosenAt: Number(row.chosenAt) }
        return saved
    }

    return {
        read,

        /** Saves the families given and keeps the others. Null goes back to where everybody starts. */
        choose: defineTransaction(
            database,
            async (
                userId: string,
                projectId: string,
                choices: Partial<Readonly<Record<PermissionFamily, PermissionChoice | null>>>
            ) => {
                const at = now()
                for (const [family, choice] of Object.entries(choices))
                    if (choice === null) await forget.run(userId, projectId, holder, family)
                    else if (choice !== undefined)
                        await save.all(userId, projectId, holder, family, choice, at)
            }
        ).immediate,

        /**
         * Saves what a card answered at `decidedAt` allows, once its action succeeded. Returns what
         * was chosen before, or undefined when the person chose something else in the meantime.
         */
        allow: defineTransaction(
            database,
            async (
                userId: string,
                projectId: string,
                family: PermissionFamily,
                decidedAt: number
            ): Promise<PermissionChoice | null | undefined> => {
                const before = (await read(userId, projectId))[family]?.choice ?? null
                const rows = await save.all(userId, projectId, holder, family, 'alone', decidedAt)
                return rows.length === 0 ? undefined : before
            }
        ).immediate,
    }
}

export type AssistantPermissionStore = ReturnType<typeof createAssistantPermissionStore>
