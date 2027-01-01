import {
    namedVersions,
    type BlockPlace,
    type PostVersion,
    type PostVersionChannel,
    type PostVersions,
} from '@postdot/core'
import { Button, buttonVariants } from '@postdot/ui/components/button'
import { cn } from '@postdot/ui/lib/utils'
import { AltArrowDownIcon } from '@solar-icons/react/linear/alt-arrow-down'
import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { useId, useLayoutEffect, useRef, useState } from 'react'

import { PostPictures } from '@/components/dots/post-pictures'
import { ChannelAvatar } from '@/components/identity-visuals'
import { api } from '@/lib/api'
import { assistantProjectPath } from '@/lib/assistant-block-navigation'
import { formatProjectDateTime } from '@/lib/date-time'
import { usePostVersions } from '@/lib/post-versions'
import { projectQueryKeys } from '@/lib/project-query-keys'
import { withFixedSpaces } from '@/lib/typography'
import * as m from '@/paraglide/messages.js'

const wide = 560
const textOf = (version: PostVersion, channelId: string) => version.texts[channelId] ?? ''

/** Whether the element has room for columns; read before the first paint. */
export function useRoom() {
    const ref = useRef<HTMLDivElement>(null)
    const [room, setRoom] = useState(false)
    useLayoutEffect(() => {
        const element = ref.current
        if (element === null) return
        const measure = () => setRoom(element.clientWidth >= wide)
        measure()
        const observer = new ResizeObserver(measure)
        observer.observe(element)
        return () => observer.disconnect()
    }, [])
    return [ref, room] as const
}

function Text({ text, lines }: { readonly text: string; readonly lines?: number | undefined }) {
    return (
        <p
            dir="auto"
            className="whitespace-pre-wrap break-words text-sm leading-6"
            style={
                lines === undefined
                    ? undefined
                    : {
                          display: '-webkit-box',
                          WebkitBoxOrient: 'vertical',
                          WebkitLineClamp: lines,
                          overflow: 'hidden',
                      }
            }>
            {withFixedSpaces(lines === undefined ? text : text.replace(/\s*\n\s*/gu, ' '))}
        </p>
    )
}

function ChannelLine({
    channel,
    timeZone,
    apart = false,
}: {
    readonly channel: PostVersionChannel
    readonly timeZone: string
    /** The time goes to the end of the line. */
    readonly apart?: boolean
}) {
    return (
        <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[13px] text-muted-foreground">
            <ChannelAvatar size="2xs" channel={channel} />
            <bdi className="min-w-0 truncate">{channel.name}</bdi>
            <span className={apart ? 'ms-auto' : 'ms-3'}>
                {formatProjectDateTime(channel.scheduledAt, timeZone)}
            </span>
        </p>
    )
}

const Chevron = ({ open }: { readonly open: boolean }) => (
    <AltArrowDownIcon
        aria-hidden="true"
        className={cn(
            'size-4 shrink-0 text-muted-foreground transition-transform motion-reduce:transition-none',
            open && 'rotate-180'
        )}
    />
)

/** The versions while nothing is taken: side by side with room, one after the other without. */
function Choice({
    set,
    pending,
    onTake,
}: {
    readonly set: PostVersions
    readonly pending: boolean
    readonly onTake: (position: number) => void
}) {
    const [ref, room] = useRoom()
    const [channelId, setChannelId] = useState(set.channels[0]?.id ?? '')
    const [opened, setOpened] = useState<number | null>(null)
    const id = useId()
    const channel = set.channels.find(item => item.id === channelId) ?? set.channels[0]
    const activeChannelId = channel?.id ?? ''
    const many = set.versions.length
    const lines = many <= 2 ? 6 : many === 3 ? 4 : 3
    return (
        <div ref={ref} className="flex flex-col gap-2">
            <PostPictures projectId={set.projectId} media={set.media} className="mt-0" />
            {set.channels.length > 1 && channel !== undefined ? (
                <div role="group" aria-label={m.versions_list_label({ subject: set.subject })}>
                    <div className="flex flex-wrap gap-1">
                        {set.channels.map(item => (
                            <Button
                                key={item.id}
                                type="button"
                                size="sm"
                                variant={item.id === channel.id ? 'secondary' : 'ghost'}
                                aria-pressed={item.id === channel.id}
                                onClick={() => setChannelId(item.id)}>
                                <ChannelAvatar size="2xs" channel={item} />
                                <bdi>{item.name}</bdi>
                            </Button>
                        ))}
                    </div>
                </div>
            ) : null}
            <ol className={cn('grid gap-2', room && (many === 3 ? 'grid-cols-3' : 'grid-cols-2'))}>
                {set.versions.map((version, index) => {
                    const text = textOf(version, activeChannelId)
                    // One that fits on a phone is shown whole, with its button beside its name.
                    const short = text.length <= lines * 42 && text.split('\n').length <= lines
                    const open = room || short || opened === index
                    const body = `${id}-${index}`
                    const title = (
                        <>
                            <span className="text-muted-foreground tabular-nums">{index + 1}</span>
                            <bdi className="min-w-0 truncate font-medium">{version.name}</bdi>
                        </>
                    )
                    const take = (label: string, className: string, strong = false) => (
                        <Button
                            type="button"
                            size={strong ? 'lg' : 'default'}
                            variant={strong ? 'default' : 'secondary'}
                            className={className}
                            disabled={pending}
                            aria-describedby={`${body}-name`}
                            onClick={() => onTake(index)}>
                            {label}
                        </Button>
                    )
                    return (
                        <li
                            key={index}
                            className="flex min-w-0 flex-col gap-1.5 rounded-md bg-surface-raised p-3.5">
                            <div className="flex min-h-7 items-center gap-2 text-sm">
                                {room || short ? (
                                    <p
                                        id={`${body}-name`}
                                        className="flex min-w-0 flex-1 items-center gap-2">
                                        {title}
                                    </p>
                                ) : (
                                    <button
                                        type="button"
                                        id={`${body}-name`}
                                        aria-expanded={open}
                                        aria-controls={body}
                                        className="flex min-w-0 flex-1 items-center gap-2 rounded-sm text-start outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-10"
                                        onClick={() => setOpened(open ? null : index)}>
                                        {title}
                                        <span className="ms-auto">
                                            <Chevron open={open} />
                                        </span>
                                    </button>
                                )}
                                {!room && short
                                    ? take(m.versions_take_button(), 'ms-auto shrink-0')
                                    : null}
                            </div>
                            <div id={body} className="flex-1">
                                <Text text={text} lines={open ? undefined : lines} />
                            </div>
                            {room
                                ? take(m.versions_take_button(), 'mt-2 w-full')
                                : open && !short
                                  ? take(m.versions_take_this_button(), 'mt-1.5 w-full', true)
                                  : null}
                        </li>
                    )
                })}
            </ol>
            {channel === undefined ? null : (
                <ChannelLine channel={channel} timeZone={set.timeZone} apart={!room} />
            )}
        </div>
    )
}

/** The versions in one line, opened again to read them or to change one's mind. */
function Others({
    set,
    label,
    pending,
    onTake,
}: {
    readonly set: PostVersions
    readonly label: string
    readonly pending: boolean
    readonly onTake: (position: number) => void
}) {
    const [open, setOpen] = useState(false)
    const [opened, setOpened] = useState<number | null>(null)
    const id = useId()
    const readOnly = set.state === 'published'
    return (
        <div className="flex max-w-[30rem] flex-col gap-2">
            <button
                type="button"
                aria-expanded={open}
                aria-controls={id}
                className="flex max-w-full items-center gap-1.5 self-start rounded-sm text-start text-[13px] text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-10"
                onClick={() => setOpen(!open)}>
                <bdi className="min-w-0 truncate">{label}</bdi>
                <Chevron open={open} />
            </button>
            {open ? (
                <ol id={id} className="flex flex-col gap-1 rounded-md bg-surface-raised p-1">
                    {set.versions.map((version, index) => {
                        const taken = index === set.chosen
                        const shown = opened === index
                        const texts =
                            set.channels.length === 0
                                ? [...new Set(Object.values(version.texts))]
                                : [
                                      ...new Set(
                                          set.channels.map(channel => textOf(version, channel.id))
                                      ),
                                  ]
                        return (
                            <li key={index}>
                                <button
                                    type="button"
                                    aria-expanded={shown}
                                    aria-controls={`${id}-${index}`}
                                    className={cn(
                                        'flex min-h-10 w-full items-center gap-2 rounded-sm px-2.5 text-start text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring',
                                        taken
                                            ? 'bg-foreground text-background'
                                            : 'hover:bg-surface-hover'
                                    )}
                                    onClick={() => setOpened(shown ? null : index)}>
                                    <span
                                        className={cn(
                                            'tabular-nums',
                                            !taken && 'text-muted-foreground'
                                        )}>
                                        {index + 1}
                                    </span>
                                    <bdi className="shrink-0 font-medium">{version.name}</bdi>
                                    {taken ? (
                                        <span className="ms-auto text-[13px] opacity-75">
                                            {m.versions_taken_label()}
                                        </span>
                                    ) : (
                                        <>
                                            <bdi className="min-w-0 flex-1 truncate text-[13px] text-muted-foreground">
                                                {shown ? '' : withFixedSpaces(texts[0] ?? '')}
                                            </bdi>
                                            <Chevron open={shown} />
                                        </>
                                    )}
                                </button>
                                {shown ? (
                                    <div
                                        id={`${id}-${index}`}
                                        className="flex flex-col gap-3 px-2.5 pb-3 pt-1.5">
                                        {texts.map(text => (
                                            <Text key={text} text={text} />
                                        ))}
                                        {taken || readOnly ? null : (
                                            <Button
                                                type="button"
                                                size="lg"
                                                disabled={pending}
                                                onClick={() => {
                                                    setOpened(null)
                                                    onTake(index)
                                                }}>
                                                {set.chosen === null
                                                    ? m.versions_take_this_button()
                                                    : m.versions_take_instead_button()}
                                            </Button>
                                        )}
                                    </div>
                                ) : null}
                            </li>
                        )
                    })}
                </ol>
            ) : null}
        </div>
    )
}

/** The taken version: the post as each channel receives it, and what to do with it. */
function Taken({
    set,
    pending,
    activeChannelIds,
    onPlace,
    onPlan,
    onLeave,
}: {
    readonly set: PostVersions
    readonly pending: boolean
    /** The project's active channels, while its list is known; undefined until it is. */
    readonly activeChannelIds: readonly string[] | undefined
    /** Places the taken text on the active channels, as the schedule press asks. */
    readonly onPlace: () => void
    readonly onPlan: () => void
    readonly onLeave: () => void
}) {
    const version = set.versions[set.chosen!]!
    const hasChannels = set.channels.length > 0
    const canPlace =
        set.state === 'taken' &&
        !hasChannels &&
        activeChannelIds !== undefined &&
        activeChannelIds.length > 0
    const groups = hasChannels
        ? Map.groupBy(set.channels, channel => textOf(version, channel.id))
        : new Map<string, PostVersionChannel[]>([
              [textOf(version, '') || (Object.values(version.texts)[0] ?? ''), []],
          ])
    const editable = set.channels.find(channel => channel.publicationId !== null)?.publicationId
    const waits = set.state === 'taken'
    return (
        <div className="flex max-w-[30rem] flex-col gap-2">
            {[...groups].map(([text, channels], groupIndex) => (
                <div
                    key={channels[0]?.id ?? `draft-${groupIndex}`}
                    className="rounded-md bg-surface-raised p-3.5">
                    <Text text={text} />
                    <PostPictures projectId={set.projectId} media={set.media} />
                    {channels.length > 0 ? (
                        <div className="mt-2.5 flex flex-col gap-1">
                            {channels.map(channel => (
                                <ChannelLine
                                    key={channel.id}
                                    channel={channel}
                                    timeZone={set.timeZone}
                                    apart
                                />
                            ))}
                        </div>
                    ) : null}
                </div>
            ))}
            <p
                role="status"
                className={cn(
                    'text-[13px]',
                    waits ? 'text-muted-foreground' : 'text-state-published'
                )}>
                {waits
                    ? hasChannels || canPlace
                        ? m.dot_card_unplanned_label()
                        : m.versions_no_channel_label()
                    : set.state === 'planned'
                      ? m.publication_state_queued()
                      : m.publication_state_published()}
            </p>
            {set.state === 'published' ? null : (
                <div className="flex flex-wrap items-center gap-2">
                    {canPlace ? (
                        <Button
                            type="button"
                            size="lg"
                            className="flex-auto"
                            disabled={pending}
                            onClick={onPlace}>
                            {m.dot_card_schedule_button()}
                        </Button>
                    ) : waits && !hasChannels ? (
                        <Link
                            to={assistantProjectPath(set.projectId, 'channels')}
                            className={buttonVariants({
                                variant: 'default',
                                size: 'lg',
                                className: 'flex-auto',
                            })}>
                            {m.channel_add()}
                        </Link>
                    ) : null}
                    {waits && hasChannels ? (
                        <Button
                            type="button"
                            size="lg"
                            className="flex-auto"
                            disabled={pending}
                            onClick={onPlan}>
                            {m.dot_card_schedule_button()}
                        </Button>
                    ) : null}
                    {editable == null ? null : (
                        <Link
                            to={assistantProjectPath(
                                set.projectId,
                                `publications/${encodeURIComponent(editable)}`
                            )}
                            className={buttonVariants({
                                variant: 'secondary',
                                size: 'lg',
                                className: waits ? 'flex-auto' : undefined,
                            })}>
                            {m.common_edit()}
                        </Link>
                    )}
                    {waits ? (
                        <Button
                            type="button"
                            size="lg"
                            variant="secondary"
                            className="flex-auto"
                            disabled={pending}
                            onClick={onLeave}>
                            {m.assistant_decline()}
                        </Button>
                    ) : null}
                </div>
            )}
        </div>
    )
}

/** Versions of one post, for one choice; then the post, with the others within reach. */
export function PostVersionsBlock({
    projectId,
    versionsId,
    place,
}: {
    readonly projectId: string
    readonly versionsId: string
    readonly place: BlockPlace
}) {
    const live = usePostVersions(projectId, versionsId, place.moved)
    const region = useRef<HTMLElement>(null)
    const set =
        live.value &&
        namedVersions(live.value, {
            without: m.method_without_label(),
            with: m.method_with_label(),
        })
    // Taken while the project had no channel: the press that follows places it on
    // the project's active channels. Showing the card never writes.
    const channelsQuery = useQuery({
        queryKey: projectQueryKeys.channels(projectId),
        queryFn: () => api.listChannels(projectId),
        refetchOnMount: 'always',
    })
    const activeChannelIds = channelsQuery.data?.channels
        .filter(channel => channel.state === 'active')
        .map(channel => channel.id)
    if (live.missing)
        return <p className="text-[13px] text-muted-foreground">{m.versions_missing_message()}</p>
    if (set === undefined)
        return (
            <p role="status" className="text-[13px] text-muted-foreground">
                {m.common_loading()}
            </p>
        )
    const take = (position: number) =>
        void live.take(position).then(done => {
            // What they pressed is gone: the reading goes on from the post.
            if (done) region.current?.focus({ preventScroll: true })
        })
    const taken = set.chosen !== null
    const count = set.versions.length
    // The post they ended with is further down, or they answered with words.
    const quiet = place.again || (!taken && (place.followed || set.state === 'left'))
    const others = taken
        ? set.edited
            ? m.activity_post_edited_message()
            : m.versions_others_label({ name: set.versions[set.chosen]!.name, count: count - 1 })
        : set.state === 'left'
          ? m.versions_none_label({ count })
          : m.versions_count_label({ count })
    return (
        <section
            ref={region}
            tabIndex={-1}
            aria-label={m.versions_list_label({ subject: set.subject })}
            data-post-versions={set.state}
            className="flex flex-col gap-2 rounded-md outline-none">
            {quiet || (set.state === 'published' && !taken) ? (
                <Others
                    set={set}
                    label={place.again ? m.versions_count_label({ count }) : others}
                    pending={live.pending}
                    onTake={take}
                />
            ) : taken ? (
                <>
                    <Taken
                        set={set}
                        pending={live.pending}
                        activeChannelIds={activeChannelIds}
                        onPlace={() => {
                            if (activeChannelIds !== undefined) void live.place(activeChannelIds)
                        }}
                        onPlan={() => void live.plan()}
                        onLeave={() => void live.leave()}
                    />
                    {count > 1 ? (
                        <Others set={set} label={others} pending={live.pending} onTake={take} />
                    ) : null}
                </>
            ) : (
                <Choice set={set} pending={live.pending} onTake={take} />
            )}
            {live.failed === null ? null : (
                <p role="alert" className="text-sm text-destructive-foreground">
                    {live.failed === 'versions_changed' || live.failed === 'versions_published'
                        ? m.versions_changed_message()
                        : m.dot_save_failed_label()}
                </p>
            )}
        </section>
    )
}

/** Three short answers to "what is wrong?", once none of the versions suits. */
export function VersionsLeftAnswers({
    projectId,
    versionsId,
    moved,
    disabled,
    onAnswer,
}: {
    readonly projectId: string
    readonly versionsId: string
    readonly moved: unknown
    readonly disabled: boolean
    readonly onAnswer: (text: string) => void
}) {
    const { value } = usePostVersions(projectId, versionsId, moved)
    if (value?.state !== 'left') return null
    return (
        <div className="mt-3 flex flex-wrap gap-2">
            {[
                m.versions_tone_button(),
                m.versions_content_button(),
                m.versions_length_button(),
            ].map(text => (
                <Button
                    key={text}
                    type="button"
                    variant="secondary"
                    disabled={disabled}
                    onClick={() => onAnswer(text)}>
                    {text}
                </Button>
            ))}
        </div>
    )
}
