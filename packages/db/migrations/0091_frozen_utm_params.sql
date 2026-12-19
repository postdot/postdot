-- Frozen link-tracking params (UTM delivery correctness).
--
-- `publication_target_revisions.utm_params_json` snapshots the effective
-- tracking inputs (utm_source, utm_medium, utm_campaign) at the moment a
-- target revision is pinned for review/scheduling. Null means no tracking
-- was in effect for that revision (marketing mode off, the post opted
-- out, no publisher connection to track through, manual delivery, or a
-- revision pinned before this column existed).
--
-- Dispatch recomposes the tracked form from the pinned clean content and
-- this snapshot on every attempt. Renaming a campaign, toggling the mode
-- or changing the opt-out afterwards can therefore never silently rewrite
-- an approved payload or drift between retries. Revisions pinned before
-- this migration carry null and dispatch untracked (fail closed: the
-- approved clean content is sent as written).

-- postdot:common
ALTER TABLE "publication_target_revisions" ADD "utm_params_json" text;
