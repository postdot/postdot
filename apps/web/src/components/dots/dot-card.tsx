import { Button, buttonVariants } from '@postdot/ui/components/button'
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuTrigger,
} from '@postdot/ui/components/dropdown-menu'
import { IconButton } from '@postdot/ui/components/icon-button'
import { Input } from '@postdot/ui/components/input'
import { MenuDotsIcon } from '@solar-icons/react/linear/menu-dots'
import { Link } from '@tanstack/react-router'
import { useState } from 'react'

import { ChannelAvatar } from '@/components/identity-visuals'
import { api } from '@/lib/api'
import { assistantActionLabel } from '@/lib/assistant-action-labels'
import { assistantProjectPath } from '@/lib/assistant-block-navigation'
import { permissionScope } from '@/lib/assistant-permissions'
import { formatProjectDateTime } from '@/lib/date-time'
import type { Dot, DotCard } from '@/lib/dots'
import * as m from '@/paraglide/messages.js'

/** What the person decides on a card. */
export interface DotCardAnswer {
    readonly allow: boolean
    readonly reason?: string
    readonly remember?: boolean
    readonly seen?: string
}

/** Actions whose button says it all; any other one is named above what it touches. */
const plainly: Readonly<Record<string, () => string>> = {
    schedule_publications: m.dot_card_schedule_button,
    publish_manual_publication: m.dot_card_publish_button,
    reply_to_comment: m.dot_card_reply_button,
}

type Target = DotCard['snapshot']['targets'][number]
type Shown = DotCard['texts'][number]

/** One text for the channels that receive the same one. */
function versionsOf(card: DotCard) {
    const versions = new Map<string, { readonly shown: Shown; readonly targets: Target[] }>()
    for (const target of card.snapshot.targets) {
        const shown = card.texts.find(item => item.id === target.id)
        if (shown === undefined) continue
        const key = JSON.stringify([shown.text, shown.thread, shown.media])
        const known = versions.get(key)
        if (known === undefined) versions.set(key, { shown, targets: [target] })
        else known.targets.push(target)
    }
    return [...versions.entries()]
}

function Pictures({
    projectId,
    media,
}: {
    readonly projectId: string
    readonly media: readonly string[]
}) {
    if (media.length === 0) return null
    return (
        <div
            className={
                media.length === 1 ? 'mt-2.5' : 'mt-2.5 grid grid-cols-2 gap-1.5 sm:grid-cols-3'
            }>
            {media.map(id => (
                <img
                    key={id}
                    src={api.mediaContentUrl(projectId, id, 'preview')}
                    alt={m.assistant_reference_media()}
                    loading="lazy"
                    className={
                        'rounded-md bg-surface-inset object-cover ' +
                        (media.length === 1
                            ? 'max-h-80 w-auto max-w-full'
                            : 'aspect-square w-full')
                    }
                />
            ))}
        </div>
    )
}

function ChannelLine({ target, when }: { readonly target: Target; readonly when: string | null }) {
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
function OtherDetails({ card }: { readonly card: DotCard }) {
    const { snapshot } = card
    const title = snapshot.post?.title ?? snapshot.draftTitle
    const lines = [
        snapshot.draftExcerpt,
        snapshot.generation?.prompt,
        ...(card.tool === 'edit_draft' ? [] : (snapshot.summaryLines ?? [])),
        snapshot.url,
    ].filter((line): line is string => typeof line === 'string' && line !== '')
    return (
        <>
            {title ? (
                <p className="font-medium">
                    <bdi>{title}</bdi>
                </p>
            ) : null}
            {lines.map((line, index) => (
                <p key={index} dir="auto" className="whitespace-pre-wrap break-words">
                    {line}
                </p>
            ))}
        </>
    )
}

const outcome = (card: DotCard, dot: Dot): string | null => {
    switch (card.state) {
        case 'done':
            return card.tool === 'schedule_publications'
                ? m.publication_state_queued()
                : m.common_done()
        case 'refused':
            return m.dot_card_refused_label()
        case 'withdrawn':
            return m.dot_card_withdrawn_message()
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
}: {
    readonly card: DotCard
    readonly dot: Dot
    /** Named when the dot takes care of several projects. */
    readonly projectName: string | null
    readonly onAnswer: (answer: DotCardAnswer) => Promise<boolean>
}) {
    const [refusing, setRefusing] = useState(false)
    const [reason, setReason] = useState('')
    const [pending, setPending] = useState(false)
    const [failed, setFailed] = useState(false)
    const { snapshot } = card
    const { timeZone } = snapshot.project
    const versions = versionsOf(card)
    const said = outcome(card, dot)
    const waits = card.state === 'waiting'
    const timeOf = (target: Target) => snapshot.scheduledAt ?? target.scheduledAt ?? null
    const planned = snapshot.scheduledAt ?? null
    const past = waits && planned !== null && planned < Date.now()
    const action = plainly[card.tool]
    const accept = action?.() ?? m.assistant_approve()
    const always =
        card.remember === null ? undefined : permissionScope(card.remember, snapshot.project.name)
    const [first] = snapshot.targets
    const editable = waits && versions.length > 0 && card.tool !== 'edit_draft' && first

    async function answer(value: DotCardAnswer) {
        setPending(true)
        setFailed(false)
        const answered = await onAnswer(value)
        setPending(false)
        if (answered) setRefusing(false)
        else setFailed(true)
    }

    if (card.state === 'withdrawn')
        return <p className="text-[13px] text-muted-foreground">{said}</p>
    return (
        <section
            data-dot-card={card.id}
            data-state={card.state}
            aria-label={waits ? m.dot_state_card_label() : assistantActionLabel(card.tool)}
            className="flex max-w-[30rem] flex-col gap-2">
            {action !== undefined && projectName === null ? null : (
                <p className="text-[13px] text-muted-foreground">
                    {[action === undefined ? assistantActionLabel(card.tool) : null, projectName]
                        .filter(part => part !== null)
                        .join(', ')}
                </p>
            )}
            {versions.length === 0 ? (
                <div className="flex flex-col gap-2 rounded-md bg-surface-raised p-3.5 text-sm leading-6">
                    <OtherDetails card={card} />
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
                                    {text}
                                </p>
                            ))}
                        </div>
                        <Pictures projectId={card.projectId} media={shown.media} />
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
            ) : null}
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
                            className="flex-1"
                            disabled={pending}
                            onClick={() =>
                                void answer({
                                    allow: false,
                                    reason: m.dot_card_newtime_text_label(),
                                })
                            }>
                            {m.dot_card_newtime_button()}
                        </Button>
                    ) : (
                        <Button
                            size="lg"
                            className="flex-1"
                            disabled={pending}
                            onClick={() => void answer({ allow: true, seen: card.seen })}>
                            {accept}
                        </Button>
                    )}
                    {editable ? (
                        <Link
                            to={assistantProjectPath(
                                card.projectId,
                                `publications/${encodeURIComponent(editable.id)}`
                            )}
                            className={buttonVariants({
                                variant: 'secondary',
                                size: 'lg',
                                className: 'flex-1',
                            })}>
                            {m.common_edit()}
                        </Link>
                    ) : null}
                    <Button
                        size="lg"
                        variant="secondary"
                        className="flex-1"
                        disabled={pending}
                        onClick={() => setRefusing(true)}>
                        {m.assistant_decline()}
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
            {failed ? (
                <p role="alert" className="text-sm text-destructive-foreground">
                    {m.dot_save_failed_label()}
                </p>
            ) : null}
        </section>
    )
}
