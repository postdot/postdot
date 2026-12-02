import type { SqlDatabase } from '@postdot/db'

export interface PostActionLockTarget {
    readonly projectId: string
    readonly postId: string
}

export type PostActionTransaction = <T>(
    operation: () => Promise<T>,
    target?: PostActionLockTarget
) => Promise<T>

/**
 * Runs an Assistant post action's drift check and write atomically in one transaction (ADR-105).
 *
 * On SQLite, `immediate` acquires the single-writer gate for the whole transaction. On PostgreSQL,
 * `SERIALIZABLE` alone lets a concurrent `posts` update commit before a `publications`-only write
 * (`cancel_post`) or read-only copy (`duplicate_post`) without forming an rw-antidependency cycle.
 * Locking the post, its publications, and their working drafts with `FOR UPDATE` in parent-then-child
 * id order (`posts` -> `publications` -> `publication_working_drafts`, matching the publisher
 * worker's `publications` -> `jobs` order) forces competing writes to wait until this transaction
 * finishes or triggers a serialization retry that re-runs the drift check against committed state.
 */
export function createPostActionTransaction(sql: SqlDatabase): PostActionTransaction {
    const lockPost =
        sql.dialect === 'postgres'
            ? sql.statement<{ id: string }, [string, string]>(
                  'select id from posts where project_id = ?1 and id = ?2 for update'
              )
            : null
    const lockPublications =
        sql.dialect === 'postgres'
            ? sql.statement<{ id: string }, [string, string]>(
                  'select id from publications where project_id = ?1 and post_id = ?2 order by id for update'
              )
            : null
    const lockWorkingDrafts =
        sql.dialect === 'postgres'
            ? sql.statement<{ publicationId: string }, [string, string]>(
                  `select drafts.publication_id as publicationId
                   from publication_working_drafts as drafts
                   inner join publications
                       on publications.project_id = drafts.project_id
                      and publications.id = drafts.publication_id
                   where publications.project_id = ?1
                     and publications.post_id = ?2
                   order by drafts.publication_id
                   for update of drafts`
              )
            : null

    return <T>(operation: () => Promise<T>, target?: PostActionLockTarget): Promise<T> =>
        sql.transaction(async () => {
            if (target && lockPost && lockPublications && lockWorkingDrafts) {
                await lockPost.get(target.projectId, target.postId)
                await lockPublications.all(target.projectId, target.postId)
                await lockWorkingDrafts.all(target.projectId, target.postId)
            }
            return operation()
        }, 'immediate')
}
