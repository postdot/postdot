-- Approval policy on the project membership.
--
-- Approval requests form one project-wide pool, and until now any member with
-- editor access could decide any request, including their own. The author's
-- own request is now always decided by someone else, and a project owner can
-- say per member whether that member may approve other people's requests and
-- whether their own publications need approval before they can be scheduled.
--
-- Both columns are the member's own setting on their direct grant; a member
-- who holds the project through a team keeps the defaults. Defaults preserve
-- what a project did before this migration: any editor could approve, and a
-- publication could be scheduled directly. An owner keeps both powers
-- regardless of the stored values.
--
-- Expand-only: older releases ignore the columns.

-- postdot:common
ALTER TABLE "project_user_grants" ADD "can_approve" bigint DEFAULT 1 NOT NULL;

ALTER TABLE "project_user_grants" ADD "requires_approval" bigint DEFAULT 0 NOT NULL;
