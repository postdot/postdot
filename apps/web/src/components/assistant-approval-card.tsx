import {
    parseAssistantPublishedUrl,
    type AssistantApprovalTarget,
    type AssistantGenerationSnapshot,
} from '@postdot/core'
import { lentTabProfile } from '@postdot/core/assistant-browser'
import type { PanelState } from '@postdot/core/assistant-conversation'
import { Button } from '@postdot/ui/components/button'
import { Disclosure } from '@postdot/ui/components/disclosure'
import type { ReactNode } from 'react'

import { AssistantGesture } from '@/components/assistant-gesture'
import { ChannelAvatar } from '@/components/identity-visuals'
import { assistantActionLabel } from '@/lib/assistant-action-labels'
import { loadApprovalDetails } from '@/lib/assistant-approval'
import { assistantProjectPath } from '@/lib/assistant-block-navigation'
import { permissionScope } from '@/lib/assistant-permissions'
import { formatProjectDateTime } from '@/lib/date-time'
import { botWords } from '@/lib/dots'
import { formatNumber } from '@/lib/format'
import { formatMessageNumber } from '@/lib/message-number'
import { withFixedSpaces } from '@/lib/typography'
import * as m from '@/paraglide/messages.js'
import { getLocale } from '@/paraglide/runtime.js'

const postActionNames = new Set(['cancel_post', 'duplicate_post', 'delete_post', 'restore_post'])

function targetStateLabel(state: string): string | null {
    switch (state) {
        case 'draft':
            return m.publication_state_draft()
        case 'scheduled':
            return m.publication_state_queued()
        case 'ready':
            return m.publication_state_ready()
        case 'publishing':
            return m.publication_state_publishing()
        case 'published':
            return m.publication_state_published()
        case 'failed':
            return m.publication_state_failed()
        case 'ambiguous':
            return m.publication_state_needs_review()
        case 'cancelled':
            return m.publication_state_cancelled()
        default:
            return null
    }
}

function ApprovalTargetRow({
    target,
    showTitle,
    showState,
    showTime,
    timeZone,
}: {
    readonly target: AssistantApprovalTarget
    readonly showTitle: boolean
    readonly showState: boolean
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
    const stateLabel = showState ? targetStateLabel(target.state) : null
    const timeValue =
        showState && target.state === 'published' && typeof target.publishedAt === 'number'
            ? target.publishedAt
            : showTime
              ? target.scheduledAt
              : null
    const externalUrl =
        showState && target.state === 'published'
            ? parseAssistantPublishedUrl(target.externalUrl)
            : undefined
    const externalHost = externalUrl ? new URL(externalUrl).host : null
    return (
        <li className="flex items-start gap-2">
            {channel ? <ChannelAvatar channel={channel} size="xs" /> : null}
            <div className="min-w-0">
                {showTitle ? (
                    <>
                        <p>
                            <bdi>{target.title || target.excerpt || m.search_untitled_post()}</bdi>
                        </p>
                        {target.title && target.excerpt ? (
                            <p className="line-clamp-3 text-muted-foreground">
                                <bdi>{target.excerpt}</bdi>
                            </p>
                        ) : null}
                    </>
                ) : null}
                <p className="text-muted-foreground">
                    <bdi>{target.channelName}</bdi>
                    {stateLabel ? `, ${stateLabel}` : null}
                    {timeValue !== null ? `, ${formatProjectDateTime(timeValue, timeZone)}` : null}
                </p>
                {externalUrl && externalHost ? (
                    <p className="text-xs text-muted-foreground">
                        <a
                            href={externalUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="underline underline-offset-2 hover:text-foreground">
                            {m.post_delete_view_on_platform()} ({externalHost})
                        </a>
                    </p>
                ) : null}
            </div>
        </li>
    )
}

/** What would be made, by which model and for how much, as far as anybody knows. */
function GenerationDetails({
    generation: { prompt, model, video, estimatedCost },
}: {
    readonly generation: AssistantGenerationSnapshot
}) {
    const locale = getLocale()
    const seconds = (value: number) =>
        formatNumber(value, locale, { style: 'unit', unit: 'second' })
    const dollars = (value: number) =>
        formatNumber(value, locale, { style: 'currency', currency: 'USD' })
    return (
        <div className="mt-2 space-y-1 text-sm break-words">
            <p className="whitespace-pre-wrap">
                <bdi>{prompt}</bdi>
            </p>
            {video ? (
                <p className="text-muted-foreground">
                    {seconds(video.seconds)}
                    {', '}
                    <bdi>{video.aspectRatio}</bdi>
                </p>
            ) : null}
            {model === null ? null : (
                <p className="text-muted-foreground">
                    {m.assistant_settings_model()}
                    {': '}
                    <bdi>{model}</bdi>
                </p>
            )}
            <p className="text-muted-foreground">
                {estimatedCost === undefined
                    ? m.assistant_generation_cost_unknown()
                    : m.assistant_generation_cost_label({ cost: dollars(estimatedCost) })}
            </p>
        </div>
    )
}

/** Reviews one parked write from the snapshot the server pinned for it (ADR-105). */
export function ApprovalCard({
    approval,
    label,
    onDecide,
    renderOpen,
    notice,
    busy,
}: {
    readonly approval: PanelState['approvals'][number]
    readonly label: string
    /** `remember` also stops asking for this kind of action in the project. */
    readonly onDecide?: ((allow: boolean, remember?: boolean) => void) | undefined
    readonly renderOpen?: (href: string) => ReactNode
    readonly notice?: string
    readonly busy?: boolean
}) {
    const data = loadApprovalDetails(approval)
    const snapshot = data?.snapshot
    const project = snapshot?.project
    const remembered =
        snapshot?.remember === undefined
            ? undefined
            : permissionScope(snapshot.remember, snapshot.project.name)
    const isPostAction = postActionNames.has(approval.name)
    const hasPostHeader = snapshot?.post !== undefined
    const hasPublishedCopies =
        approval.name === 'delete_post' &&
        (data?.targets.some(target => target.state === 'published') ?? false)
    const time = snapshot?.scheduledAt
    const href =
        data && project && project.id !== 'browser'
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
                showTitle={!hasPostHeader}
                showState={isPostAction}
                showTime={time === undefined}
                timeZone={project.timeZone}
            />
        ) : null
    const ours = snapshot?.sourceOurs?.ours === true ? snapshot.sourceOurs : undefined
    const adds = snapshot?.sourceProposal !== undefined
    return (
        <section
            data-assistant-approval
            aria-label={m.assistant_approval_title()}
            className="mt-4 rounded-md border border-border bg-surface-raised p-3 [--gesture-hole:var(--surface-raised)]">
            <div className="flex min-h-9 items-center gap-2.5">
                <AssistantGesture gesture="waiting" />
                <h3 className="text-sm font-medium">
                    {ours === undefined
                        ? m.assistant_approval_title()
                        : m.source_ours_title({ source: ours.name })}
                </h3>
            </div>
            <p className="mt-1 text-sm">
                {snapshot?.sourceOurs !== undefined
                    ? assistantActionLabel('set_source_ours')
                    : label}
            </p>
            {notice ? <p className="text-sm text-muted-foreground">{notice}</p> : null}
            {project && project.id !== 'browser' ? (
                <p className="text-sm break-words text-muted-foreground">
                    {m.nav_project()}
                    {': '}
                    <bdi>{project.name}</bdi>
                </p>
            ) : null}
            {snapshot?.browserSubmit ? (
                <div className="mt-2 space-y-1 text-sm break-words">
                    <p>
                        <bdi>{snapshot.browserSubmit.summary}</bdi>
                    </p>
                    {snapshot.browserSubmit.targetKind || snapshot.browserSubmit.targetLabel ? (
                        <p className="text-muted-foreground">
                            {snapshot.browserSubmit.targetKind === 'submit-button'
                                ? m.assistant_browser_target_submit_button()
                                : snapshot.browserSubmit.targetKind === 'submit-input'
                                  ? m.assistant_browser_target_submit_input()
                                  : snapshot.browserSubmit.targetKind === 'enter-in-form'
                                    ? m.assistant_browser_target_enter_form()
                                    : snapshot.browserSubmit.targetKind === 'post-shortcut'
                                      ? m.assistant_browser_target_post_shortcut()
                                      : ''}{' '}
                            {snapshot.browserSubmit.targetKind && snapshot.browserSubmit.targetLabel
                                ? ': '
                                : ''}
                            {snapshot.browserSubmit.targetLabel ? (
                                <bdi>{snapshot.browserSubmit.targetLabel}</bdi>
                            ) : null}
                        </p>
                    ) : null}
                    <p className="text-muted-foreground">
                        {m.assistant_approval_browser_session()}
                        {': '}
                        <bdi>
                            {snapshot.browserSubmit.profile === lentTabProfile
                                ? m.assistant_approval_lent_tab_label()
                                : snapshot.browserSubmit.profile}
                        </bdi>
                    </p>
                    {(snapshot.browserSubmit.origin ?? snapshot.url) ? (
                        <p className="text-muted-foreground">
                            {m.assistant_approval_browser_origin()}
                            {': '}
                            <bdi>{snapshot.browserSubmit.origin ?? snapshot.url}</bdi>
                        </p>
                    ) : null}
                </div>
            ) : null}
            {snapshot?.generation ? <GenerationDetails generation={snapshot.generation} /> : null}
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
                        </>
                    ) : null}
                    {(approval.name === 'duplicate_post' || approval.name === 'create_draft') &&
                    (snapshot.channels ?? []).length > 0 ? (
                        <p className="text-muted-foreground">
                            {m.nav_channels()}
                            {': '}
                            {(snapshot.channels ?? []).map((channel, index) => (
                                <bdi key={channel.id}>
                                    {index > 0 ? ', ' : ''}
                                    {channel.name}
                                </bdi>
                            ))}
                        </p>
                    ) : null}
                    {data.preview.length > 0 ? (
                        <ul className="space-y-1">{data.preview.map(row)}</ul>
                    ) : null}
                    {data.hidden > 0 ? (
                        <Disclosure
                            data-approval-all-targets
                            summary={
                                <>
                                    {m.assistant_approval_all({
                                        count: formatMessageNumber(data.targets.length),
                                    })}
                                </>
                            }
                            summaryClassName="cursor-pointer text-muted-foreground">
                            <ul className="mt-1 space-y-1">{data.targets.map(row)}</ul>
                        </Disclosure>
                    ) : null}
                    {snapshot.targetsTruncated ? (
                        <p className="text-muted-foreground">{m.assistant_approval_truncated()}</p>
                    ) : null}
                    {(snapshot.media ?? []).length > 0 ? (
                        <p className="text-muted-foreground">
                            {m.assistant_reference_media()}
                            {': '}
                            {(snapshot.media ?? []).map((item, index) => (
                                <bdi key={item.id}>
                                    {index > 0 ? ', ' : ''}
                                    {item.name}
                                </bdi>
                            ))}
                        </p>
                    ) : null}
                    {(snapshot.summaryLines ?? []).length > 0 ? (
                        <div className="space-y-1">
                            {(snapshot.summaryLines ?? []).map((line, index) => (
                                <p
                                    key={`${index}-${line}`}
                                    className="whitespace-pre-wrap text-muted-foreground">
                                    <bdi>{line}</bdi>
                                </p>
                            ))}
                        </div>
                    ) : null}
                    {snapshot.sourceOurs !== undefined ? (
                        <div className="space-y-0.5 pt-1">
                            <p className="text-muted-foreground">
                                {withFixedSpaces(
                                    !snapshot.sourceOurs.ours
                                        ? m.source_ours_off_hint({
                                              bot: botWords().bot,
                                          })
                                        : snapshot.sourceOurs.kind === 'repository'
                                          ? m.source_ours_repository_description({
                                                bot: botWords().bot,
                                                level: m.permission_level_alone_label(),
                                            })
                                          : m.source_ours_description({
                                                bot: botWords().bot,
                                                level: m.permission_level_alone_label(),
                                            })
                                )}
                            </p>
                        </div>
                    ) : null}
                </div>
            ) : null}
            {hasPublishedCopies ? (
                <p className="mt-2 text-sm text-muted-foreground" data-approval-published-stays>
                    {m.post_delete_published_stays()}
                </p>
            ) : null}
            {data?.canApprove ? null : (
                <p className="text-sm text-muted-foreground" role="status">
                    {m.assistant_approval_unavailable()}
                </p>
            )}
            {time !== undefined && project ? (
                <p className="text-sm text-muted-foreground">
                    {m.assistant_new_time({
                        time: formatProjectDateTime(time, project.timeZone),
                    })}
                </p>
            ) : null}
            {data?.url ? (
                <p className="text-sm break-all text-muted-foreground">
                    {m.assistant_approval_url()}
                    {': '}
                    <bdi dir="ltr">{data.url}</bdi>
                </p>
            ) : null}
            {snapshot?.exceedCadence === true ? (
                <p className="text-sm text-muted-foreground">{m.assistant_over_limit()}</p>
            ) : null}
            {onDecide || (href && renderOpen) ? (
                <div className="mt-3 flex flex-wrap gap-2">
                    {onDecide ? (
                        <>
                            <Button
                                onClick={() => onDecide(true)}
                                size="sm"
                                disabled={busy || data?.canApprove !== true}>
                                {ours !== undefined
                                    ? m.source_ours_label()
                                    : adds
                                      ? m.common_add()
                                      : m.assistant_approve()}
                            </Button>
                            <Button
                                onClick={() => onDecide(false)}
                                size="sm"
                                variant="outline"
                                disabled={busy}>
                                {ours !== undefined
                                    ? m.voice_refuse_button()
                                    : adds
                                      ? m.source_add_refuse_button()
                                      : m.assistant_decline()}
                            </Button>
                        </>
                    ) : null}
                    {href && renderOpen ? <div className="ms-auto">{renderOpen(href)}</div> : null}
                </div>
            ) : null}
            {onDecide && remembered !== undefined && data?.canApprove ? (
                <Button
                    data-approve-always
                    variant="secondary"
                    disabled={busy}
                    onClick={() => onDecide(true, true)}
                    className="mt-2 h-auto w-full flex-col gap-0 py-2 whitespace-normal">
                    {m.assistant_approve_always_button()}
                    <span className="text-xs font-normal text-muted-foreground">
                        <bdi>{remembered}</bdi>
                    </span>
                </Button>
            ) : null}
        </section>
    )
}
