/**
 * Whether a row of `member` runs its workspace, as a SQL condition. Better Auth may hold several
 * roles in one column, separated by commas.
 */
export const managesWorkspace = (member: string): string =>
    `(',' || replace(${member}.role, ' ', '') || ',' like '%,owner,%'
      or ',' || replace(${member}.role, ' ', '') || ',' like '%,admin,%')`

/**
 * The live-grant visibility rule the analytics reads share, as a SQL fragment over the
 * `projects` row: a subject reads a project through a live grant, direct or by team, or as an
 * owner or administrator of its workspace. An
 * actor row alone never grants a read — revoking a grant leaves the actor behind — and a
 * grant can exist before its actor is created.
 *
 * `subjectPlaceholder` is the parameter holding the subject id (the project id is `?1` in
 * every statement that uses this fragment).
 */
export function liveProjectGrantVisibility(subjectPlaceholder = '?2'): string {
    return String.raw`(
        exists (
            select 1
            from project_user_grants as grants
            where grants.project_id = projects.id
              and grants.user_id = ${subjectPlaceholder}
        )
        or exists (
            select 1
            from workspaces
            inner join project_team_grants as team_grants
                on team_grants.project_id = projects.id
            inner join team
                on team.id = team_grants.team_id
               and team.organization_id = workspaces.organization_id
            inner join team_member
                on team_member.team_id = team.id
               and team_member.user_id = ${subjectPlaceholder}
            inner join member
                on member.organization_id = workspaces.organization_id
               and member.user_id = team_member.user_id
            where workspaces.id = projects.workspace_id
        )
        or exists (
            select 1
            from workspaces
            inner join member
                on member.organization_id = workspaces.organization_id
               and member.user_id = ${subjectPlaceholder}
               and ${managesWorkspace('member')}
            where workspaces.id = projects.workspace_id
        )
    )`
}
