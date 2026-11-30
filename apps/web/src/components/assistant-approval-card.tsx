import type { AssistantApprovalTarget } from '@postdot/core'
import { Button } from '@postdot/ui/components/button'
import type { ReactNode } from 'react'

import { ChannelAvatar } from '@/components/identity-visuals'
import { loadApprovalDetails } from '@/lib/assistant-approval'
import { assistantProjectPath } from '@/lib/assistant-block-navigation'
import type { PanelState } from '@/lib/assistant-conversation'
import { formatProjectDateTime } from '@/lib/date-time'
import * as m from '@/paraglide/messages.js'

function ApprovalTargetRow({
    target,
    showTitle,
    showTime,
    timeZone,
}: {
    readonly target: AssistantApprovalTarget
    readonly showTitle: boolean
    readonly showTime: boolean
    readonly timeZone: string
}) {
    const channel =
        target.channelId === undefined
            ? undefined
            : {
                  id: target.channelId,
                  name: target.channelName,
                  profileId: target.channelProfileId ?? 'custom',
                  imageUrl: target.channelImageUrl ?? null,
              }
    return (
        <li className="flex items-start gap-2">
            {channel ? <ChannelAvatar channel={channel} size="xs" /> : null}
            <div className="min-w-0">
                {showTitle ? (
                    <p>
                        <bdi>{target.title || m.search_untitled_post()}</bdi>
                    </p>
                ) : null}
                <p className="text-muted-foreground">
                    <bdi>{target.channelName}</bdi>
                    {showTime && target.scheduledAt !== null
                        ? ` · ${formatProjectDateTime(target.scheduledAt, timeZone)} (${timeZone})`
                        : null}
                </p>
            </div>
        </li>
    )
}

/** Reviews one parked write from the snapshot the server pinned for it (ADR-105). */
export function ApprovalCard({
    approval,
    label,
    onDecide,
    renderOpen,
}: {
    readonly approval: PanelState['approvals'][number]
    readonly label: string
    readonly onDecide: (allow: boolean) => void
    readonly renderOpen: (href: string) => ReactNode
}) {
    const data = loadApprovalDetails(approval)
    const snapshot = data?.snapshot
    const project = snapshot?.project
    const attachMedia = approval.name === 'attach_media'
    const time = snapshot?.scheduledAt
    const href =
        data && project
            ? assistantProjectPath(
                  project.id,
                  data.path,
                  data.path === 'queue' ? { view: 'channels' } : {}
              )
            : undefined
    const row = (target: AssistantApprovalTarget) =>
        project ? (
            <ApprovalTargetRow
                key={target.id}
                target={target}
                showTitle={!attachMedia}
                showTime={time === undefined}
                timeZone={project.timeZone}
            />
        ) : null
    return (
        <section
            aria-label={m.assistant_approval_title()}
            className="mt-4 rounded-md border border-border bg-surface-raised p-3">
            <h3 className="text-sm font-medium">{m.assistant_approval_title()}</h3>
            <p className="mt-1 text-sm">{label}</p>
            {project ? (
                <p className="text-sm break-words text-muted-foreground">
                    {m.nav_project()}
                    {' · '}
                    <bdi>{project.name}</bdi>
                </p>
            ) : null}
            {snapshot?.crossProject ? (
                <p className="text-sm font-medium" data-approval-cross-project>
                    {m.assistant_approval_other_project()}
                </p>
            ) : null}
            {data && snapshot ? (
                <div className="mt-2 space-y-1 text-sm break-words">
                    {snapshot.post ? (
                        <p>
                            <bdi>{snapshot.post.title || m.search_untitled_post()}</bdi>
                        </p>
                    ) : null}
                    {approval.name === 'create_draft' ? (
                        <>
                            <p>
                                <bdi>{snapshot.draftTitle || m.search_untitled_post()}</bdi>
                            </p>
                            {snapshot.draftExcerpt ? (
                                <p className="whitespace-pre-wrap text-muted-foreground">
                                    <bdi>{snapshot.draftExcerpt}</bdi>
                                </p>
                            ) : null}
                            {(snapshot.channels ?? []).length > 0 ? (
                                <p className="text-muted-foreground">
                                    {m.nav_channels()}
                                    {' · '}
                                    {(snapshot.channels ?? []).map((channel, index) => (
                                        <bdi key={channel.id}>
                                            {index > 0 ? ', ' : ''}
                                            {channel.name}
                                        </bdi>
                                    ))}
                                </p>
                            ) : null}
                        </>
                    ) : null}
                    {data.preview.length > 0 ? (
                        <ul className="space-y-1">{data.preview.map(row)}</ul>
                    ) : null}
                    {data.hidden > 0 ? (
                        <details data-approval-all-targets>
                            <summary className="cursor-pointer text-muted-foreground">
                                {m.assistant_approval_all({ count: data.targets.length })}
                            </summary>
                            <ul className="mt-1 space-y-1">{data.targets.map(row)}</ul>
                        </details>
                    ) : null}
                    {snapshot.targetsTruncated ? (
                        <p className="text-muted-foreground">{m.assistant_approval_truncated()}</p>
                    ) : null}
                    {(snapshot.media ?? []).length > 0 ? (
                        <p className="text-muted-foreground">
                            {m.assistant_reference_media()}
                            {' · '}
                            {(snapshot.media ?? []).map((item, index) => (
                                <bdi key={item.id}>
                                    {index > 0 ? ', ' : ''}
                                    {item.name}
                                </bdi>
                            ))}
                        </p>
                    ) : null}
                </div>
            ) : null}
            {data?.canApprove ? null : (
                <p className="text-sm text-muted-foreground" role="status">
                    {m.assistant_approval_unavailable()}
                </p>
            )}
            {time !== undefined && project ? (
                <p className="text-sm text-muted-foreground">
                    {m.assistant_new_time({
                        time: `${formatProjectDateTime(time, project.timeZone)} (${project.timeZone})`,
                    })}
                </p>
            ) : null}
            {data?.url ? (
                <p className="text-sm break-all text-muted-foreground">
                    {m.assistant_approval_url()}
                    {' · '}
                    <bdi dir="ltr">{data.url}</bdi>
                </p>
            ) : null}
            {snapshot?.exceedCadence === true ? (
                <p className="text-sm text-muted-foreground">{m.assistant_over_limit()}</p>
            ) : null}
            <div className="mt-3 flex flex-wrap gap-2">
                <Button
                    onClick={() => onDecide(true)}
                    size="sm"
                    disabled={data?.canApprove !== true}>
                    {m.assistant_approve()}
                </Button>
                <Button onClick={() => onDecide(false)} size="sm" variant="outline">
                    {m.assistant_decline()}
                </Button>
                {href ? <div className="ml-auto">{renderOpen(href)}</div> : null}
            </div>
        </section>
    )
}
