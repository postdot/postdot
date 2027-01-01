import { refusedDraftStayed } from '@postdot/core/bot-conversation'
import type { DotCardReason, OutsideSight } from '@postdot/core/bot-conversation'
import { Button, buttonVariants } from '@postdot/ui/components/button'
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuTrigger,
} from '@postdot/ui/components/dropdown-menu'
import { IconButton } from '@postdot/ui/components/icon-button'
import { Input } from '@postdot/ui/components/input'
import { ArrowRightUpIcon } from '@solar-icons/react/linear/arrow-right-up'
import { ChatRoundIcon } from '@solar-icons/react/linear/chat-round'
import { GlobalIcon } from '@solar-icons/react/linear/global'
import { MenuDotsIcon } from '@solar-icons/react/linear/menu-dots'
import { Link } from '@tanstack/react-router'
import { useState } from 'react'

import { useAssistantWorkspace } from '@/components/assistant-workspace-context'
import { BotCard, BotReady } from '@/components/dots/bot-card'
import { PostPictures } from '@/components/dots/post-pictures'
import { ChannelAvatar } from '@/components/identity-visuals'
import { assistantActionLabel } from '@/lib/assistant-action-labels'
import { assistantProjectPath } from '@/lib/assistant-block-navigation'
import { permissionScope } from '@/lib/assistant-permissions'
import { formatProjectDateTime } from '@/lib/date-time'
import {
    botLimitMessage,
    botWords,
    comingDay,
    useDots,
    versionsOf,
    type Dot,
    type DotCard,
    type DotCardAnswer,
    type DotCardTarget,
} from '@/lib/dots'
import { useLanguage } from '@/lib/i18n'
import { withFixedSpaces } from '@/lib/typography'
import * as m from '@/paraglide/messages.js'

/** The bot a card created, under the name it has now. */
function NewBot({
    id,
    fallback,
}: {
    readonly id: string
    readonly fallback: { readonly name: string; readonly face: string }
}) {
    const { enabled } = useAssistantWorkspace()
    const { name, face } = useDots(enabled).data?.dots.find(dot => dot.id === id) ?? fallback
    return (
        <div className="rounded-md bg-surface-raised p-3.5">
            <BotReady bot={{ dotId: id, name, face }} />
        </div>
    )
}

/** Actions whose button says it all; any other one is named above what it touches. */
const plainly: Readonly<Record<string, () => string>> = {
    schedule_publications: m.dot_card_schedule_button,
    publish_manual_publication: m.dot_card_publish_button,
    reply_to_comment: m.dot_card_reply_button,
}

/** What an action is called above what it touches, when its button does not say it all. */
function titleOf(card: DotCard, locale: string): string | null {
    if (card.tool in plainly) return null
    if (card.tool === 'create_project' && card.snapshot.targets[0]?.id !== 'new')
        return m.dot_card_join_project_label()
    if (card.tool !== 'edit_draft') return assistantActionLabel(card.tool)
    // What changes for the person, not which record is edited.
    const at = card.snapshot.targets.find(target => target.scheduledAt != null)?.scheduledAt
    return at == null
        ? m.dot_card_new_text_label()
        : m.dot_card_new_text_day_label({
              day: comingDay(at, card.snapshot.project.timeZone, locale),
          })
}

function ChannelLine({
    target,
    when,
}: {
    readonly target: DotCardTarget
    readonly when: string | null
}) {
    return (
        <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[13px] text-muted-foreground">
            {target.channelId === undefined ? null : (
                <ChannelAvatar
                    size="2xs"
                    channel={{
                        id: target.channelId,
                        name: target.channelName,
                        profileId: target.channelProfileId ?? 'custom',
                        imageUrl: target.channelImageUrl ?? null,
                    }}
                />
            )}
            <bdi className="min-w-0 truncate">{target.channelName}</bdi>
            {when === null ? null : <span className="ms-auto">{when}</span>}
        </p>
    )
}

/** What the card is about when it is not a post as its channels receive it. */
function OtherDetails({ card, name }: { readonly card: DotCard; readonly name: string }) {
    const { snapshot } = card
    const firstTarget = snapshot.targets[0]
    const title =
        snapshot.post?.title ??
        snapshot.draftTitle ??
        (firstTarget !== undefined &&
        firstTarget.channelName === '' &&
        snapshot.sourceOurs?.ours !== true
            ? firstTarget.title
            : null)
    const lines = [
        snapshot.browserSubmit?.summary,
        snapshot.browserSubmit?.targetLabel,
        snapshot.draftExcerpt,
        snapshot.generation?.prompt,
        ...(card.tool === 'edit_draft' ? [] : (snapshot.summaryLines ?? [])),
        snapshot.url,
    ].filter((line): line is string => typeof line === 'string' && line !== '')
    const ours = snapshot.sourceOurs
    const words =
        ours === undefined ? null : { bot: botWords().bot, level: m.permission_level_alone_label() }
    return (
        <>
            {title ? (
                <p className="font-medium">
                    <bdi>{title}</bdi>
                </p>
            ) : null}
            {lines.map((line, index) => (
                <p key={index} className="whitespace-pre-wrap break-words">
                    <bdi>{withFixedSpaces(line)}</bdi>
                </p>
            ))}
            {card.tool === 'create_project' ? (
                <p className="text-[13px] text-muted-foreground">
                    {m.dot_card_project_access_message({ name })}
                </p>
            ) : null}
            {ours !== undefined && words !== null ? (
                <div className="space-y-0.5">
                    {ours.ours ? (
                        <p className="text-[13px] text-muted-foreground">
                            {m.source_ours_title({ source: ours.name })}
                        </p>
                    ) : null}
                    <p className="text-[13px] text-muted-foreground">
                        {withFixedSpaces(
                            !ours.ours
                                ? m.source_ours_off_hint({ bot: words.bot })
                                : ours.kind === 'repository'
                                  ? m.source_ours_repository_description(words)
                                  : m.source_ours_description(words)
                        )}
                    </p>
                </div>
            ) : null}
        </>
    )
}

/** Its post was deleted meanwhile: there is nothing left to decide. */
const draftGone = ({ snapshot, texts }: DotCard) =>
    texts.length === 0 &&
    snapshot.targets.some(({ id, channelName }) => id !== 'new' && channelName !== '')

const outcome = (card: DotCard, dot: Dot): string | null => {
    switch (card.state) {
        case 'done':
            return card.tool === 'schedule_publications'
                ? m.publication_state_queued()
                : m.common_done()
        case 'refused':
            return m.dot_card_refused_label()
        case 'withdrawn':
            return draftGone(card)
                ? m.dot_card_draft_gone_message()
                : m.dot_card_withdrawn_message()
        case 'failed':
            return m.dot_card_changed_message({ name: dot.name })
        case 'running':
            return m.dot_card_running_label()
        case 'waiting':
            return null
    }
}

/**
 * Something the dot wants to do, with the real content of each channel. It waits as long as needed;
 * once answered, it says what came of it and goes quiet.
 */
export function DotCardView({
    card,
    dot,
    projectName,
    onAnswer,
    onTakeBack,
    onOurs,
    onSeePage,
    onMore,
}: {
    readonly card: DotCard
    readonly dot: Dot
    /** Named when the dot takes care of several projects. */
    readonly projectName: string | null
    /** Answers with the code of what went wrong; null when nothing did. */
    readonly onAnswer: (answer: DotCardAnswer) => Promise<string | null>
    /** Puts back the draft that left with the refusal; false when it could not. */
    readonly onTakeBack: () => Promise<boolean>
    /** Says that everything in a source is theirs; false when it could not be kept. */
    readonly onOurs: (sourceId: string) => Promise<boolean>
    /** Shows the page a card is about, in the browser of the dot. */
    readonly onSeePage: (() => void) | undefined
    /** Asks for other ways of saying the post; undefined while the bot is busy. */
    readonly onMore: (() => void) | undefined
}) {
    const { locale } = useLanguage()
    const { enabled } = useAssistantWorkspace()
    const most = useDots(enabled).data?.most
    const [refusing, setRefusing] = useState(false)
    const [reason, setReason] = useState('')
    const [pending, setPending] = useState(false)
    const [failed, setFailed] = useState<string | null>(null)
    const { snapshot } = card
    const { timeZone } = snapshot.project
    const versions = versionsOf(card)
    const said = outcome(card, dot)
    const waits = card.state === 'waiting'
    const timeOf = (target: DotCardTarget) => snapshot.scheduledAt ?? target.scheduledAt ?? null
    const planned = snapshot.scheduledAt ?? null
    const past = waits && planned !== null && planned < Date.now()
    const action = plainly[card.tool]
    const ours = snapshot.sourceOurs?.ours === true ? snapshot.sourceOurs : undefined
    const adds = card.tool === 'add_source'
    const accept =
        action?.() ??
        (ours !== undefined ? m.source_ours_label() : adds ? m.common_add() : m.assistant_approve())
    const refuse =
        ours !== undefined
            ? m.voice_refuse_button()
            : adds
              ? m.source_add_refuse_button()
              : m.assistant_decline()
    const plans = card.tool === 'schedule_publications' && versions.length > 0
    // A new project does not belong to the one the conversation was in.
    const place = card.tool === 'create_project' ? null : projectName
    const title = [titleOf(card, locale), place].filter(part => part !== null).join(', ')
    const always =
        card.remember === null ? undefined : permissionScope(card.remember, snapshot.project.name)
    const [first] = snapshot.targets
    const editable = waits && versions.length > 0 && card.tool !== 'edit_draft' && first

    // What it read helps to decide: with its passage, it comes before the buttons.
    const shownReads = card.because?.some(reason => (reason.seen?.length ?? 0) > 0) === true
    const reasons = <CardReasons reasons={card.because ?? []} name={dot.name} onOurs={onOurs} />

    async function answer(value: DotCardAnswer) {
        setPending(true)
        setFailed(null)
        const problem = await onAnswer(value)
        setPending(false)
        setFailed(problem)
        if (problem === null) setRefusing(false)
    }
    const failure =
        failed === null ? null : (
            <p role="alert" className="text-sm text-destructive-foreground">
                {failed === 'dot_limit' ? botLimitMessage(most) : m.dot_save_failed_label()}
            </p>
        )

    if (card.state === 'withdrawn')
        return <p className="text-[13px] text-muted-foreground">{said}</p>
    if (snapshot.bot !== undefined && card.state !== 'refused')
        return (
            <section
                data-dot-card={card.id}
                data-state={card.state}
                className="flex max-w-[30rem] flex-col gap-2">
                {card.state === 'done' && card.answer !== null ? (
                    <NewBot id={card.answer} fallback={snapshot.bot} />
                ) : (
                    <BotCard
                        proposal={snapshot.bot}
                        pending={pending || !waits}
                        onCreate={bot => void answer({ allow: true, bot })}
                        onRefuse={() => void answer({ allow: false })}
                    />
                )}
                {failure}
            </section>
        )
    return (
        <section
            data-dot-card={card.id}
            data-state={card.state}
            aria-label={waits ? m.dot_state_card_label() : assistantActionLabel(card.tool)}
            className="flex max-w-[30rem] flex-col gap-2">
            {title === '' ? null : <p className="text-[13px] text-muted-foreground">{title}</p>}
            {versions.length === 0 ? (
                <div className="flex flex-col gap-2 rounded-md bg-surface-raised p-3.5 text-sm leading-6">
                    <OtherDetails card={card} name={dot.name} />
                    {snapshot.targets.map(target => (
                        <ChannelLine
                            key={target.id}
                            target={target}
                            when={
                                timeOf(target) === null
                                    ? null
                                    : formatProjectDateTime(timeOf(target), timeZone)
                            }
                        />
                    ))}
                </div>
            ) : (
                versions.map(([key, { shown, targets }]) => (
                    <div key={key} className="rounded-md bg-surface-raised p-3.5">
                        <div dir="auto" className="flex flex-col gap-3 text-sm leading-6">
                            {[shown.text, ...shown.thread].map((text, index) => (
                                <p key={index} className="whitespace-pre-wrap break-words">
                                    {withFixedSpaces(text)}
                                </p>
                            ))}
                        </div>
                        <PostPictures projectId={card.projectId} media={shown.media} />
                        <div className="mt-2.5 flex flex-col gap-1">
                            {targets.map(target => (
                                <ChannelLine
                                    key={target.id}
                                    target={target}
                                    when={
                                        timeOf(target) === null
                                            ? null
                                            : formatProjectDateTime(timeOf(target), timeZone)
                                    }
                                />
                            ))}
                        </div>
                    </div>
                ))
            )}
            {snapshot.exceedCadence === true && waits ? (
                <p className="text-[13px] text-muted-foreground">{m.assistant_over_limit()}</p>
            ) : null}
            {said === null ? null : (
                <p
                    role="status"
                    className={
                        'text-[13px] ' +
                        (card.state === 'done' ? 'text-state-published' : 'text-muted-foreground')
                    }>
                    {said}
                </p>
            )}
            {past ? (
                <p className="text-[13px] text-muted-foreground">{m.dot_card_past_message()}</p>
            ) : waits ? (
                <p className="text-[13px] text-muted-foreground">
                    {card.tool === 'schedule_publications'
                        ? m.dot_card_unplanned_label()
                        : m.dot_card_undone_label()}
                </p>
            ) : null}
            {refusedDraftStayed(card) ? (
                <p className="text-[13px] text-muted-foreground">{m.dot_card_stays_note()}</p>
            ) : null}
            {card.kept ? (
                <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-[13px] text-muted-foreground">
                    <span>{m.dot_card_gone_note()}</span>
                    <Button
                        size="sm"
                        variant="secondary"
                        disabled={pending}
                        onClick={() => {
                            setPending(true)
                            setFailed(null)
                            void onTakeBack().then(done => {
                                setPending(false)
                                if (!done) setFailed('')
                            })
                        }}>
                        {m.dot_card_back_button()}
                    </Button>
                </div>
            ) : null}
            {waits && shownReads ? reasons : null}
            {!waits ? null : refusing ? (
                <form
                    className="flex flex-wrap gap-2"
                    onSubmit={event => {
                        event.preventDefault()
                        void answer({
                            allow: false,
                            ...(reason.trim() === '' ? {} : { reason: reason.trim() }),
                        })
                    }}>
                    <Input
                        autoFocus
                        aria-label={m.dot_card_reason_label()}
                        placeholder={m.dot_card_reason_label()}
                        className="h-10 min-w-48 flex-1 bg-surface-raised"
                        maxLength={1_000}
                        value={reason}
                        onChange={event => setReason(event.target.value)}
                        onKeyDown={event => {
                            if (event.key !== 'Escape') return
                            event.stopPropagation()
                            setRefusing(false)
                        }}
                    />
                    <Button type="submit" size="lg" disabled={pending}>
                        {m.assistant_decline()}
                    </Button>
                    <Button
                        type="button"
                        size="lg"
                        variant="ghost"
                        disabled={pending}
                        onClick={() => setRefusing(false)}>
                        {m.common_cancel()}
                    </Button>
                </form>
            ) : (
                <div className="flex flex-wrap items-center gap-2">
                    {past ? (
                        <Button
                            size="lg"
                            className="flex-auto"
                            disabled={pending}
                            onClick={() =>
                                void answer({
                                    allow: false,
                                    reason: m.dot_card_new_time_text_label(),
                                })
                            }>
                            {m.dot_card_new_time_button()}
                        </Button>
                    ) : (
                        <Button
                            size="lg"
                            className="flex-auto"
                            disabled={pending}
                            onClick={() => void answer({ allow: true, seen: card.seen })}>
                            {accept}
                        </Button>
                    )}
                    {snapshot.browserSubmit !== undefined && onSeePage !== undefined ? (
                        <Button
                            size="lg"
                            variant="secondary"
                            className="flex-auto"
                            onClick={onSeePage}>
                            {m.dot_page_show_button()}
                        </Button>
                    ) : null}
                    {editable ? (
                        <Link
                            to={assistantProjectPath(
                                card.projectId,
                                `publications/${encodeURIComponent(editable.id)}`
                            )}
                            className={buttonVariants({
                                variant: 'secondary',
                                size: 'lg',
                                className: 'flex-auto',
                            })}>
                            {m.common_edit()}
                        </Link>
                    ) : null}
                    <Button
                        size="lg"
                        variant="secondary"
                        className="flex-auto"
                        disabled={pending}
                        onClick={() =>
                            // A no to a source needs no reason.
                            ours !== undefined || adds
                                ? void answer({ allow: false })
                                : setRefusing(true)
                        }>
                        {refuse}
                    </Button>
                    {always === undefined || past ? null : (
                        <DropdownMenu>
                            <DropdownMenuTrigger
                                render={
                                    <IconButton
                                        label={m.dot_card_more_label()}
                                        variant="ghost"
                                        size="icon-lg"
                                        disabled={pending}>
                                        <MenuDotsIcon aria-hidden="true" />
                                    </IconButton>
                                }
                            />
                            <DropdownMenuContent align="end" className="max-w-72">
                                <DropdownMenuItem
                                    className="flex-col items-start gap-0"
                                    onClick={() =>
                                        void answer({
                                            allow: true,
                                            remember: true,
                                            seen: card.seen,
                                        })
                                    }>
                                    {m.assistant_approve_always_button()}
                                    <bdi className="text-xs text-muted-foreground">{always}</bdi>
                                </DropdownMenuItem>
                            </DropdownMenuContent>
                        </DropdownMenu>
                    )}
                </div>
            )}
            {failure}
            {waits && !refusing && !shownReads ? reasons : null}
            {plans && waits && !refusing ? (
                <Button
                    size="lg"
                    variant="secondary"
                    className="self-start"
                    disabled={pending || onMore === undefined}
                    onClick={onMore}>
                    {m.versions_more_button()}
                </Button>
            ) : null}
        </section>
    )
}

/** The comments and pages that made it ask, each with who wrote it, where and a passage. */
function ReadElsewhere({
    seen,
    name,
}: {
    readonly seen: readonly OutsideSight[]
    readonly name: string
}) {
    return (
        <div
            role="note"
            className="flex flex-col gap-2.5 rounded-md bg-surface-inset p-3.5 text-[13px]">
            <p className="font-medium">{m.dot_card_read_title({ name })}</p>
            <ul className="flex flex-col gap-3">
                {seen.map((sight, index) => {
                    const Icon = sight.kind === 'comment' ? ChatRoundIcon : GlobalIcon
                    const title =
                        sight.kind === 'comment'
                            ? m.dot_card_comment_label({ author: sight.name || '?' })
                            : sight.name || sight.where
                    return (
                        <li key={index} className="flex gap-2.5">
                            <Icon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
                            <div className="min-w-0 flex-1">
                                <bdi className="block break-words font-medium">{title}</bdi>
                                {sight.where === '' ? null : (
                                    <bdi className="line-clamp-1 text-muted-foreground">
                                        {sight.kind === 'comment'
                                            ? m.dot_card_under_label({ post: sight.where })
                                            : sight.where}
                                    </bdi>
                                )}
                                {sight.passage === null ? null : (
                                    <p dir="auto" className="mt-0.5 break-words text-sm">
                                        {withFixedSpaces(
                                            m.dot_card_quote_label({ text: sight.passage })
                                        )}
                                    </p>
                                )}
                            </div>
                            {sight.url === null ? null : (
                                <a
                                    href={sight.url}
                                    target="_blank"
                                    rel="noopener noreferrer nofollow"
                                    aria-label={`${m.common_view()}: ${title}`}
                                    className="-m-2 self-start rounded-sm p-2 text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
                                    <ArrowRightUpIcon aria-hidden="true" className="size-4" />
                                </a>
                            )}
                        </li>
                    )
                })}
            </ul>
            <p className="text-muted-foreground">{withFixedSpaces(m.dot_card_read_note())}</p>
        </div>
    )
}

/** Why somebody who may act alone still asks, and what the person can do about it. */
function CardReasons({
    reasons,
    name,
    onOurs,
}: {
    readonly reasons: readonly DotCardReason[]
    readonly name: string
    readonly onOurs: (sourceId: string) => Promise<boolean>
}) {
    const [pending, setPending] = useState(false)
    const [failed, setFailed] = useState(false)
    if (reasons.length === 0) return null
    const seen = reasons.flatMap(reason => reason.seen ?? [])
    if (seen.length > 0) return <ReadElsewhere seen={seen} name={name} />
    return (
        <div className="space-y-1 text-[13px] text-muted-foreground">
            {reasons.map(reason => (
                <p
                    key={`${reason.sourceId}:${reason.issues}`}
                    role="status"
                    className="break-words">
                    {withFixedSpaces(
                        (reason.sourceId === null
                            ? m.source_card_elsewhere_message
                            : reason.issues
                              ? m.source_card_issues_message
                              : reason.ours
                                ? m.source_card_ours_message
                                : m.source_card_message)({ name, source: reason.name })
                    )}{' '}
                    {reason.sourceId !== null && reason.canSay && !reason.ours ? (
                        <button
                            type="button"
                            disabled={pending}
                            className="rounded-sm font-medium text-primary outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 pointer-coarse:py-2"
                            onClick={() => {
                                setPending(true)
                                void onOurs(reason.sourceId!).then(done => {
                                    setPending(false)
                                    setFailed(!done)
                                })
                            }}>
                            {m.source_ours_label()}
                        </button>
                    ) : null}
                </p>
            ))}
            {failed ? (
                <p role="alert" className="text-destructive-foreground">
                    {m.dot_save_failed_label()}
                </p>
            ) : null}
        </div>
    )
}
