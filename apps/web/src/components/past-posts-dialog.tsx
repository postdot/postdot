import { Alert, AlertDescription } from '@postdot/ui/components/alert'
import { Button, buttonVariants } from '@postdot/ui/components/button'
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from '@postdot/ui/components/dialog'
import { Field, FieldDescription, FieldLabel } from '@postdot/ui/components/field'
import { Input } from '@postdot/ui/components/input'
import { Skeleton, SkeletonRegion } from '@postdot/ui/components/skeleton'
import { Switch } from '@postdot/ui/components/switch'
import { toast } from '@postdot/ui/components/toast'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { useId, useState } from 'react'

import { channelProfileLabel } from '@/components/dashboard-publication-parts'
import { formatApiError, type Channel } from '@/lib/api'
import { formatBytes, formatNumber, formatTime } from '@/lib/format'
import { useLanguage } from '@/lib/i18n'
import {
    bringPastPosts,
    channelPastPostsKey,
    pastPostsRunning,
    refreshPosts,
    removePastPosts,
    stopPastPosts,
    useChannelPastPosts,
    type PastPostsImport,
    type PastPostsStatus,
} from '@/lib/past-posts'
import * as m from '@/paraglide/messages.js'

type PastPostsTarget = Pick<Channel, 'id' | 'name' | 'profileId'>

/** A name keeps its own direction inside a sentence of another. */
const isolated = (name: string) => `\u2068${name}\u2069`

/** What cannot be asked for, or could not go on, in words. */
function unavailableSentence(reason: PastPostsStatus['unavailable'], network: string) {
    switch (reason) {
        case 'no_reliable_history':
            return m.past_posts_no_history_message({ network })
        case 'wider_authorization':
            return m.past_posts_wider_message()
        case 'billed_reads_off':
            return m.past_posts_billed_off_message({ network })
        default:
            return m.past_posts_not_connected_message()
    }
}
function problemSentence(problem: PastPostsImport['problem'], network: string) {
    switch (problem) {
        case 'reconnect':
            return m.past_posts_reconnect_message()
        case 'forbidden':
            return m.past_posts_forbidden_message()
        case 'missing_permission':
            return m.past_posts_permission_message({ network })
        case 'channel_changed':
            return m.past_posts_changed_message()
        default:
            return m.past_posts_unavailable_message({ network })
    }
}

/** Brings what an account already published (SPEC-030): asks, follows, stops, and goes on. */
export function PastPostsDialog({
    channel,
    projectId,
    timeZone,
    onClose,
}: {
    readonly channel: PastPostsTarget
    readonly projectId: string
    readonly timeZone: string
    readonly onClose: () => void
}) {
    useLanguage()
    const queryClient = useQueryClient()
    const query = useChannelPastPosts(projectId, channel.id)
    const network = channelProfileLabel(channel.profileId)
    // Asking again, from what an earlier import left.
    const [asking, setAsking] = useState(false)
    const current = query.data?.import ?? null
    const settle = async (status: PastPostsStatus) => {
        queryClient.setQueryData(channelPastPostsKey(projectId, channel.id), status)
        await queryClient.invalidateQueries({ queryKey: ['project', projectId, 'past-posts'] })
    }
    const bring = useMutation({
        mutationFn: (input: Parameters<typeof bringPastPosts>[2]) =>
            bringPastPosts(projectId, channel.id, input),
        onSuccess: async status => {
            setAsking(false)
            await settle(status)
        },
    })
    const stop = useMutation({
        mutationFn: () => stopPastPosts(projectId, channel.id),
        onSuccess: settle,
    })
    const error = bring.error ?? stop.error ?? query.error

    return (
        <Dialog
            open
            onOpenChange={open => {
                if (!open) onClose()
            }}>
            <DialogContent
                size="form"
                className="flex max-h-[calc(100dvh-2rem)] min-h-0 flex-col overflow-hidden">
                <DialogHeader className="shrink-0">
                    <DialogTitle>
                        {m.past_posts_title({ channel: isolated(channel.name) })}
                    </DialogTitle>
                    <DialogDescription>{m.past_posts_description()}</DialogDescription>
                </DialogHeader>
                {error ? (
                    <Alert variant="destructive" role="alert">
                        <AlertDescription>{formatApiError(error)}</AlertDescription>
                    </Alert>
                ) : null}
                {query.isPending ? (
                    <SkeletonRegion className="grid gap-3" label={m.common_loading()}>
                        <Skeleton className="h-9 w-full rounded-md" />
                        <Skeleton className="h-9 w-full rounded-md" />
                    </SkeletonRegion>
                ) : null}
                {query.data === undefined ? null : current !== null && !asking ? (
                    <ImportProgress
                        channelId={channel.id}
                        current={current}
                        network={network}
                        pending={bring.isPending || stop.isPending}
                        projectId={projectId}
                        timeZone={timeZone}
                        // What a network bills is agreed on each time.
                        onAgain={() =>
                            query.data.billed || current.state === 'completed'
                                ? setAsking(true)
                                : bring.mutate({
                                      range: current.range,
                                      copyPictures: current.copyPictures,
                                  })
                        }
                        available={query.data.available}
                        onClose={onClose}
                        onStop={() => stop.mutate()}
                    />
                ) : query.data.available ? (
                    <ImportForm
                        network={network}
                        pending={bring.isPending}
                        status={query.data}
                        onCancel={onClose}
                        onSubmit={bring.mutate}
                    />
                ) : (
                    <p className="text-sm">
                        {unavailableSentence(query.data.unavailable, network)}
                    </p>
                )}
            </DialogContent>
        </Dialog>
    )
}

function ImportForm({
    network,
    onCancel,
    onSubmit,
    pending,
    status,
}: {
    readonly network: string
    readonly onCancel: () => void
    readonly onSubmit: (input: Parameters<typeof bringPastPosts>[2]) => void
    readonly pending: boolean
    readonly status: PastPostsStatus
}) {
    const { locale } = useLanguage()
    const id = useId()
    const [range, setRange] = useState<PastPostsImport['range']>(status.import?.range ?? '3_months')
    const [copyPictures, setCopyPictures] = useState(status.import?.copyPictures ?? true)
    const [typed, setTyped] = useState('')
    const maximum = Number(typed)
    const agreed = !status.billed || (Number.isInteger(maximum) && maximum >= 5)
    const ranges = [
        { value: '3_months', label: m.past_posts_range_months_label() },
        { value: '1_year', label: m.past_posts_range_year_label() },
        {
            value: 'all',
            label: m.past_posts_range_all_label({
                count: formatNumber(status.limits.posts, locale),
            }),
        },
    ] as const
    return (
        <form
            className="contents"
            onSubmit={event => {
                event.preventDefault()
                if (agreed) onSubmit({ range, copyPictures, ...(status.billed ? { maximum } : {}) })
            }}>
            <div className="-mx-1 min-h-0 space-y-5 overflow-y-auto overscroll-contain px-1 pb-1">
                <fieldset className="grid gap-1.5">
                    <legend className="mb-2 text-sm font-medium">
                        {m.past_posts_range_label()}
                    </legend>
                    {ranges.map(({ label, value }) => (
                        <label
                            key={value}
                            className={`flex cursor-pointer items-center gap-3 rounded-md px-3 py-2.5 text-sm transition-colors focus-within:ring-3 focus-within:ring-ring/50 ${range === value ? 'bg-secondary' : 'bg-surface-control hover:bg-muted'}`}>
                            <input
                                checked={range === value}
                                className="size-4 accent-primary"
                                name={`${id}-range`}
                                onChange={() => setRange(value)}
                                type="radio"
                                value={value}
                            />
                            {label}
                        </label>
                    ))}
                </fieldset>
                {status.billed ? (
                    <Field>
                        <FieldLabel htmlFor={`${id}-maximum`}>
                            {m.past_posts_maximum_label()}
                        </FieldLabel>
                        <Input
                            id={`${id}-maximum`}
                            aria-describedby={`${id}-maximum-note`}
                            className="w-32 tabular-nums"
                            inputMode="numeric"
                            min={5}
                            required
                            type="number"
                            value={typed}
                            onChange={event => setTyped(event.target.value)}
                        />
                        <FieldDescription id={`${id}-maximum-note`}>
                            {m.past_posts_maximum_note({ network })}
                        </FieldDescription>
                    </Field>
                ) : null}
                <div className="flex items-start justify-between gap-6">
                    <label htmlFor={`${id}-pictures`} className="min-w-0">
                        <span className="block text-sm font-medium">
                            {m.past_posts_pictures_label()}
                        </span>
                        <span
                            id={`${id}-pictures-note`}
                            className="mt-0.5 block text-sm text-muted-foreground">
                            {m.past_posts_pictures_note({
                                size: formatBytes(status.limits.pictureBytes, locale),
                                network,
                            })}
                        </span>
                    </label>
                    <Switch
                        id={`${id}-pictures`}
                        aria-describedby={`${id}-pictures-note`}
                        checked={copyPictures}
                        onCheckedChange={setCopyPictures}
                    />
                </div>
                <p className="text-sm text-muted-foreground">{m.past_posts_audience_note()}</p>
            </div>
            <DialogFooter className="shrink-0">
                <Button type="button" variant="ghost" onClick={onCancel}>
                    {m.common_cancel()}
                </Button>
                <Button type="submit" disabled={pending || !agreed}>
                    {m.past_posts_start_label()}
                </Button>
            </DialogFooter>
        </form>
    )
}

function ImportProgress({
    available,
    channelId,
    current,
    network,
    onAgain,
    onClose,
    onStop,
    pending,
    projectId,
    timeZone,
}: {
    readonly available: boolean
    readonly channelId: string
    readonly current: PastPostsImport
    readonly network: string
    readonly onAgain: () => void
    readonly onClose: () => void
    readonly onStop: () => void
    readonly pending: boolean
    readonly projectId: string
    readonly timeZone: string
}) {
    const { locale } = useLanguage()
    const running = pastPostsRunning(current)
    const details = [
        [m.past_posts_joined_label(), current.joined],
        [m.past_posts_already_label(), current.alreadyHere],
        [m.past_posts_left_out_label(), current.leftOut],
        [m.past_posts_missed_label(), current.picturesMissed],
    ] as const
    return (
        <>
            <div className="-mx-1 min-h-0 space-y-5 overflow-y-auto overscroll-contain px-1 pb-1">
                {current.state === 'failed' ? (
                    <Alert variant="destructive" role="alert">
                        <AlertDescription>
                            {problemSentence(current.problem, network)}
                        </AlertDescription>
                    </Alert>
                ) : null}
                <p aria-live="polite" className="flex flex-wrap items-baseline gap-x-2.5">
                    <span
                        data-past-posts-count={current.brought}
                        className="text-4xl font-medium tabular-nums">
                        {formatNumber(current.brought, locale)}
                    </span>
                    <span className="text-sm text-muted-foreground">
                        {m.past_posts_count_label()}
                    </span>
                </p>
                {details.some(([, count]) => count > 0) ? (
                    <dl className="grid gap-1.5 text-sm">
                        {details.map(([label, count]) =>
                            count === 0 ? null : (
                                <div key={label} className="flex justify-between gap-6">
                                    <dt className="min-w-0 text-muted-foreground">{label}</dt>
                                    <dd className="tabular-nums">{formatNumber(count, locale)}</dd>
                                </div>
                            )
                        )}
                    </dl>
                ) : null}
                {running ? (
                    <p className="text-sm text-muted-foreground">
                        {current.resumeAt !== null && current.resumeAt > Date.now()
                            ? m.past_posts_paused_note({
                                  network,
                                  time: formatTime(current.resumeAt, timeZone, locale),
                              })
                            : m.past_posts_running_note()}
                    </p>
                ) : current.state === 'stopped' ? (
                    <p className="text-sm text-muted-foreground">{m.past_posts_stopped_note()}</p>
                ) : current.state === 'completed' && current.brought === 0 ? (
                    <p className="text-sm text-muted-foreground">{m.past_posts_none_note()}</p>
                ) : null}
            </div>
            <DialogFooter className="shrink-0">
                {running ? (
                    <>
                        <Button type="button" variant="ghost" disabled={pending} onClick={onStop}>
                            {m.past_posts_stop_label()}
                        </Button>
                        <Button type="button" onClick={onClose}>
                            {m.common_close()}
                        </Button>
                    </>
                ) : (
                    <>
                        {available ? (
                            <Button
                                type="button"
                                variant={current.state === 'completed' ? 'ghost' : 'default'}
                                disabled={pending}
                                onClick={onAgain}>
                                {current.state !== 'completed'
                                    ? m.common_continue()
                                    : current.more
                                      ? m.past_posts_older_label()
                                      : m.past_posts_newer_label()}
                            </Button>
                        ) : null}
                        {current.state === 'completed' && current.brought > 0 ? (
                            <Link
                                className={buttonVariants({ variant: 'default' })}
                                to="/dashboard/projects/$projectId/queue"
                                params={{ projectId }}
                                search={{
                                    channelId,
                                    filter: 'published',
                                    sort: undefined,
                                    tagIds: undefined,
                                }}>
                                {m.planning_title()}
                            </Link>
                        ) : null}
                    </>
                )}
            </DialogFooter>
        </>
    )
}

/** Takes imported posts out of Postdot, and says beside it that the network keeps them all. */
export function PastPostsRemovalDialog({
    channel,
    projectId,
    onClose,
}: {
    readonly channel: PastPostsTarget
    readonly projectId: string
    readonly onClose: () => void
}) {
    const { locale } = useLanguage()
    const queryClient = useQueryClient()
    const query = useChannelPastPosts(projectId, channel.id)
    const network = channelProfileLabel(channel.profileId)
    const remove = useMutation({
        mutationFn: () => removePastPosts(projectId, channel.id),
        onSuccess: async () => {
            await refreshPosts(queryClient, projectId)
            toast.add({ title: m.past_posts_removed_label(), type: 'success' })
            onClose()
        },
    })
    const error = remove.error ?? query.error
    const counts = [
        [m.past_posts_remove_count_label(), query.data?.removes ?? 0],
        [m.past_posts_remove_keeps_label(), query.data?.keeps ?? 0],
    ] as const
    return (
        <Dialog
            open
            onOpenChange={open => {
                if (!open && !remove.isPending) onClose()
            }}>
            <DialogContent>
                <DialogHeader>
                    <DialogTitle>
                        {m.past_posts_remove_title({ channel: isolated(channel.name) })}
                    </DialogTitle>
                    <DialogDescription className="font-medium text-foreground">
                        {m.past_posts_remove_network_message({ network })}
                    </DialogDescription>
                </DialogHeader>
                {error ? (
                    <Alert variant="destructive" role="alert">
                        <AlertDescription>{formatApiError(error)}</AlertDescription>
                    </Alert>
                ) : null}
                {query.data === undefined ? null : (
                    <dl className="grid gap-1.5 text-sm">
                        {counts.map(([label, count]) => (
                            <div key={label} className="flex justify-between gap-6">
                                <dt className="min-w-0 text-muted-foreground">{label}</dt>
                                <dd className="tabular-nums">{formatNumber(count, locale)}</dd>
                            </div>
                        ))}
                    </dl>
                )}
                <DialogFooter>
                    <Button
                        type="button"
                        variant="ghost"
                        disabled={remove.isPending}
                        onClick={onClose}>
                        {m.common_cancel()}
                    </Button>
                    <Button
                        type="button"
                        variant="destructive"
                        disabled={remove.isPending || (query.data?.removes ?? 0) === 0}
                        onClick={() => remove.mutate()}>
                        {m.past_posts_remove_action()}
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    )
}
