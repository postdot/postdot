import { jsonEachTextFromSql } from './sql/dialect'

/**
 * The one audience predicate for shared Assistant conversations (SPEC-021).
 *
 * A conversation is readable as a whole or not at all: every scope it has ever used must still
 * be satisfied by live access, so narrowing a scope can never widen the audience. The predicate
 * reads only the tables that already record access, projects and lifecycle state, which lets the
 * list, search and inbox surfaces rank and count after exclusion in one statement instead of
 * resolving an audience per row.
 */
export interface SharedAudienceSql {
    /** Placeholder of the viewer's user id, for example `?1`. */
    readonly viewer: string
    /** Placeholder of the JSON array of the viewer's project ids, already keyed by its ceiling. */
    readonly projects: string
    /** Placeholder of an optional project filter, `''` when unused. */
    readonly projectFilter?: string
    /** Placeholder of an optional channel filter, `''` when unused. */
    readonly channelFilter?: string
}

export function sharedAudienceSql(
    dialect: 'sqlite' | 'postgres',
    { viewer, projects, projectFilter, channelFilter }: SharedAudienceSql,
    alias = 'c'
): string {
    const viewerProjects = jsonEachTextFromSql(dialect, projects, 'viewer_project')
    const readableProject = `s.project_id in (
        select viewer_project.value from ${viewerProjects}
    )`
    // A project whose own lifecycle, or its workspace's, is retiring is not readable, which is
    // the same answer the audience resolver gives for the read path.
    // `bp` never shadows a caller alias, so the same text works inside any `not exists`.
    const blocked = (projectId: string) => `exists (
        select 1 from projects bp
        left join resource_lifecycles lp on lp.kind = 'project' and lp.resource_id = bp.id
        left join resource_lifecycles lw on lw.kind = 'workspace' and lw.resource_id = bp.workspace_id
        where bp.id = ${projectId}
          and (lp.state in ('deleting', 'deleted') or lw.state in ('deleting', 'deleted'))
    )`
    const filters = [
        ...(projectFilter === undefined
            ? []
            : [
                  `and (${projectFilter} = '' or exists (
                      select 1 from assistant_shared_scopes s
                      where s.conversation_id = ${alias}.id and s.project_id = ${projectFilter}
                  ) or exists (
                      select 1 from assistant_shared_scope_projects p
                      where p.conversation_id = ${alias}.id and p.project_id = ${projectFilter}
                  ))`,
              ]),
        ...(channelFilter === undefined
            ? []
            : [
                  `and (${channelFilter} = '' or exists (
                      select 1 from assistant_shared_scopes s
                      where s.conversation_id = ${alias}.id and s.channel_id = ${channelFilter}
                  ))`,
              ]),
    ]
    return `not exists (
            select 1 from assistant_shared_scopes s
            where s.conversation_id = ${alias}.id
              and not (
                  (s.scope_kind = 'private' and s.private_user_id = ${viewer})
                  or (s.scope_kind = 'project' and ${readableProject})
                  or (s.scope_kind = 'channel' and ${readableProject}
                      and exists (
                          select 1 from project_channel_attachments a
                          join channels ch on ch.workspace_id = a.workspace_id and ch.id = a.channel_id
                          where a.project_id = s.project_id and a.channel_id = s.channel_id
                            and a.state = 'active' and ch.state = 'active'))
                  or (s.scope_kind = 'cross_project'
                      and exists (
                          select 1 from assistant_shared_scope_projects p0
                          where p0.conversation_id = s.conversation_id and p0.position = s.position)
                      and not exists (
                          select 1 from assistant_shared_scope_projects p
                          where p.conversation_id = s.conversation_id and p.position = s.position
                            and p.project_id not in (select viewer_project.value from ${viewerProjects})))
              )
        )
        and not exists (
            select 1 from assistant_shared_scopes s
            where s.conversation_id = ${alias}.id and s.project_id is not null
              and ${blocked('s.project_id')}
        )
        and not exists (
            select 1 from assistant_shared_scope_projects p
            where p.conversation_id = ${alias}.id and ${blocked('p.project_id')}
        )
        ${filters.join('\n        ')}`
}

/** The projects the viewer may read, already intersected with the key's project ceiling. */
export function sharedViewerProjectIds(
    projectIds: readonly string[],
    key: { readonly projectIds: readonly string[] | null } | undefined
): readonly string[] {
    if (key === undefined || key.projectIds === null) return projectIds
    return projectIds.filter(id => key.projectIds!.includes(id))
}
