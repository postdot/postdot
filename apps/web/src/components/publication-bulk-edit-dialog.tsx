import { Button } from '@postdot/ui/components/button'
import {
    Dialog,
    DialogContent,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from '@postdot/ui/components/dialog'
import { Input } from '@postdot/ui/components/input'
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from '@postdot/ui/components/select'
import { cn } from '@postdot/ui/lib/utils'
import { useEffect, useMemo, useState } from 'react'

import type { PublicationSummary } from '@/lib/api'
import { bulkEditDiffPreview, bulkEditPostDiffs, type BulkEditPostDiff } from '@/lib/bulk-edit-diff'
import { formatSignedShift } from '@/lib/bulk-shift-format'
import { formatList } from '@/lib/format'
import { useLanguage } from '@/lib/i18n'
import { formatMessageNumber } from '@/lib/message-number'
import { publicationIdentityLabel } from '@/lib/publication-identity'
import * as m from '@/paraglide/messages.js'

export interface BulkEditInput {
    readonly postIds: readonly string[]
    readonly addTagIds?: readonly string[]
    readonly removeTagIds?: readonly string[]
    readonly addChannelIds?: readonly string[]
    readonly removeChannelIds?: readonly string[]
    readonly shift?: { readonly amount: number; readonly unit: 'hours' | 'days' }
}

export interface BulkEditOutcome {
    readonly appliedPostIds: readonly string[]
    readonly refused: readonly { readonly postId: string; readonly code: string }[]
}

type RefusalCode =
    | 'published'
    | 'approval_required'
    | 'cadence_limit'
    | 'invalid_state'
    | 'not_found'

function reasonMessage(code: string): string {
    switch (code) {
        case 'published':
            return m.queue_bulk_edit_reason_published_message()
        case 'approval_required':
            return m.queue_bulk_edit_reason_approval_message()
        case 'cadence_limit':
            return m.queue_bulk_edit_reason_cadence_message()
        case 'not_found':
            return m.queue_bulk_edit_reason_not_found_message()
        default:
            return m.queue_bulk_edit_reason_invalid_message()
    }
}

/** Why a post cannot take the change, decided from the rows already loaded. */
function preRefusal(publications: readonly PublicationSummary[]): RefusalCode | null {
    const live = publications.filter(publication => publication.state !== 'cancelled')
    if (live.length === 0) return 'invalid_state'
    if (live.some(p => p.state === 'published' || p.state === 'publishing')) return 'published'
    if (live.some(p => p.state === 'failed' || p.state === 'ambiguous')) return 'invalid_state'
    return null
}

function ToggleChip({
    active,
    children,
    dataAttribute,
    onToggle,
}: {
    readonly active: boolean
    readonly children: string
    readonly dataAttribute: string
    readonly onToggle: () => void
}) {
    return (
        <button
            type="button"
            aria-pressed={active}
            data-bulk-edit-choice={dataAttribute}
            onClick={onToggle}
            className={cn(
                'rounded-full border border-border px-2.5 py-1 text-xs transition-colors',
                active
                    ? 'bg-surface-selected font-medium text-foreground'
                    : 'bg-surface-raised text-foreground hover:bg-surface-hover'
            )}>
            {children}
        </button>
    )
}

/**
 * One post's line in the diff: what it takes, or that it already carries the change. A post
 * that already has everything asked of it says so instead of counting as work (P5).
 */
function bulkEditPostLine(
    diff: BulkEditPostDiff,
    locale: string,
    shift: BulkEditInput['shift']
): string {
    const parts: string[] = []
    const additions = [...diff.addedTags, ...diff.addedChannels]
    const removals = [...diff.removedTags, ...diff.removedChannels]
    if (additions.length > 0)
        parts.push(
            m.queue_bulk_edit_summary_add_message({ items: formatList(additions, locale, 'unit') })
        )
    if (removals.length > 0)
        parts.push(
            m.queue_bulk_edit_summary_remove_message({
                items: formatList(removals, locale, 'unit'),
            })
        )
    if (diff.shifts && shift !== undefined)
        parts.push(
            m.queue_bulk_edit_summary_shift_message({
                shift: formatSignedShift(shift.amount, shift.unit, locale),
            })
        )
    if (diff.changes) return formatList(parts, locale, 'unit')
    const unchanged: string[] = []
    if (diff.alreadyTagged.length > 0) unchanged.push(m.queue_bulk_edit_already_tagged_message())
    if (diff.notTagged.length > 0) unchanged.push(m.queue_bulk_edit_not_tagged_message())
    if (diff.alreadyOnChannels.length > 0) unchanged.push(m.queue_bulk_edit_already_on_channel())
    if (diff.notOnChannels.length > 0) unchanged.push(m.queue_bulk_edit_not_on_channel())
    return formatList(unchanged, locale, 'unit')
}

/**
 * Bulk edit with its diff in view: tags, channels and a time shift over the
 * queue selection. Posts that cannot take the change are named before
 * applying (published or broken work), the diff counts only the rest, and
 * the server's per-post refusals are reported on the same dialog. The
 * composer's autosaved draft is never part of this selection: it is not a
 * publication yet, so no bulk action can drop it.
 */
export function PublicationBulkEditDialog({
    channels,
    onApply,
    onApplied,
    onOpenChange,
    open,
    publications,
    tags,
}: {
    readonly channels: readonly { readonly id: string; readonly name: string }[]
    readonly onApply: (input: BulkEditInput) => Promise<BulkEditOutcome | null>
    readonly onApplied: (appliedCount: number) => void
    readonly onOpenChange: (open: boolean) => void
    readonly open: boolean
    /** The selected publications only; a composer draft never reaches here. */
    readonly publications: readonly PublicationSummary[]
    readonly tags: readonly { readonly id: string; readonly name: string }[]
}) {
    const { locale } = useLanguage()
    const [addTagIds, setAddTagIds] = useState<ReadonlySet<string>>(new Set())
    const [removeTagIds, setRemoveTagIds] = useState<ReadonlySet<string>>(new Set())
    const [addChannelIds, setAddChannelIds] = useState<ReadonlySet<string>>(new Set())
    const [removeChannelIds, setRemoveChannelIds] = useState<ReadonlySet<string>>(new Set())
    const [shiftEnabled, setShiftEnabled] = useState(false)
    const [shiftAmount, setShiftAmount] = useState('1')
    const [shiftUnit, setShiftUnit] = useState<'hours' | 'days'>('days')
    const [shiftDirection, setShiftDirection] = useState(1)
    const [applying, setApplying] = useState(false)
    const [outcome, setOutcome] = useState<BulkEditOutcome | null>(null)

    useEffect(() => {
        if (!open) return
        setAddTagIds(new Set())
        setRemoveTagIds(new Set())
        setAddChannelIds(new Set())
        setRemoveChannelIds(new Set())
        setShiftEnabled(false)
        setShiftAmount('1')
        setShiftUnit('days')
        setShiftDirection(1)
        setApplying(false)
        setOutcome(null)
    }, [open])

    const byPost = useMemo(() => {
        const groups = new Map<string, PublicationSummary[]>()
        for (const publication of publications) {
            const group = groups.get(publication.postId) ?? []
            group.push(publication)
            groups.set(publication.postId, group)
        }
        return [...groups.entries()].map(([postId, members]) => ({
            postId,
            members,
            lead: members[0]!,
            refusal: preRefusal(members),
        }))
    }, [publications])

    const eligible = byPost.filter(post => post.refusal === null)
    const refusedPreview = byPost.filter(post => post.refusal !== null)
    const presentTagIds = useMemo(
        () =>
            new Set(
                eligible.flatMap(post =>
                    post.members.flatMap(member =>
                        member.state === 'cancelled' ? [] : member.tagIds
                    )
                )
            ),
        [eligible]
    )
    // A tag is addable where some eligible post does not carry it yet, and
    // removable where at least one eligible post does.
    const addableTags = tags.filter(tag =>
        eligible.some(post =>
            post.members
                .filter(member => member.state !== 'cancelled')
                .every(member => !member.tagIds.includes(tag.id))
        )
    )
    const removableTags = tags.filter(tag => presentTagIds.has(tag.id))
    const addableChannels = channels.filter(channel =>
        eligible.some(post => !post.members.some(member => member.channelId === channel.id))
    )
    const removableChannels = channels.filter(channel =>
        eligible.some(post =>
            post.members.some(
                member => member.channelId === channel.id && member.state !== 'cancelled'
            )
        )
    )

    const amount = Number(shiftAmount)
    const shiftValid = Number.isSafeInteger(amount) && amount > 0 && amount <= 3660
    const shift: BulkEditInput['shift'] =
        shiftEnabled && shiftValid
            ? { amount: amount * shiftDirection, unit: shiftUnit }
            : undefined
    const hasChanges =
        addTagIds.size > 0 ||
        removeTagIds.size > 0 ||
        addChannelIds.size > 0 ||
        removeChannelIds.size > 0 ||
        shift !== undefined

    const summarySentences: string[] = []
    const addedTagNames = tags.filter(tag => addTagIds.has(tag.id)).map(tag => tag.name)
    const removedTagNames = tags.filter(tag => removeTagIds.has(tag.id)).map(tag => tag.name)
    const addedChannelNames = channels
        .filter(channel => addChannelIds.has(channel.id))
        .map(channel => channel.name)
    const removedChannelNames = channels
        .filter(channel => removeChannelIds.has(channel.id))
        .map(channel => channel.name)
    if (addedTagNames.length > 0 || addedChannelNames.length > 0)
        summarySentences.push(
            m.queue_bulk_edit_summary_add_message({
                items: [...addedTagNames, ...addedChannelNames].join(', '),
            })
        )
    if (removedTagNames.length > 0 || removedChannelNames.length > 0)
        summarySentences.push(
            m.queue_bulk_edit_summary_remove_message({
                items: [...removedTagNames, ...removedChannelNames].join(', '),
            })
        )
    if (shift !== undefined)
        summarySentences.push(
            m.queue_bulk_edit_summary_shift_message({
                shift: formatSignedShift(shift.amount, shift.unit, locale),
            })
        )
    // P5: the dialog lists what each post takes, and says so when a post already carries the
    // chosen change. Counting them into one sentence promised work that would not happen.
    const postDiffs = bulkEditPostDiffs({
        publications: eligible.flatMap(post => post.members),
        selection: {
            addTagIds,
            removeTagIds,
            addChannelIds,
            removeChannelIds,
            shifts: shift !== undefined,
        },
        tags,
        channels,
    })
    const postTitleByPostId = new Map(
        byPost.map(post => [post.postId, publicationIdentityLabel(post.lead)] as const)
    )
    const diffPreview = bulkEditDiffPreview(
        postDiffs.map(diff => ({
            ...diff,
            line: bulkEditPostLine(diff, locale, shift),
        }))
    )
    const diffLine =
        eligible.length === 0 || summarySentences.length === 0
            ? m.queue_bulk_edit_no_changes_message()
            : `${m.queue_selected_posts({ count: eligible.length })}. ${summarySentences
                  .map(sentence => (sentence.endsWith('.') ? sentence : `${sentence}.`))
                  .join(' ')}`

    // A name is added or removed, never both: choosing one side clears the other.
    const toggle = (
        set: (update: (current: ReadonlySet<string>) => ReadonlySet<string>) => void,
        clear: (update: (current: ReadonlySet<string>) => ReadonlySet<string>) => void,
        id: string
    ) => {
        set(current => {
            const next = new Set(current)
            if (next.has(id)) {
                next.delete(id)
                return next
            }
            next.add(id)
            clear(other => {
                const cleared = new Set(other)
                cleared.delete(id)
                return cleared
            })
            return next
        })
    }

    function handleClose(nextOpen: boolean) {
        onOpenChange(nextOpen)
    }

    async function handleApply() {
        if (!hasChanges || eligible.length === 0 || applying) return
        setApplying(true)
        const result = await onApply({
            postIds: eligible.map(post => post.postId),
            addTagIds: addTagIds.size > 0 ? [...addTagIds] : undefined,
            removeTagIds: removeTagIds.size > 0 ? [...removeTagIds] : undefined,
            addChannelIds: addChannelIds.size > 0 ? [...addChannelIds] : undefined,
            removeChannelIds: removeChannelIds.size > 0 ? [...removeChannelIds] : undefined,
            shift,
        })
        setApplying(false)
        if (result === null) return
        setOutcome(result)
        // The toast confirms what went through, naming the count, whether or not some posts
        // were refused (P5).
        if (result.appliedPostIds.length > 0) onApplied(result.appliedPostIds.length)
        if (result.refused.length === 0) onOpenChange(false)
    }

    const outcomeTitleByPostId = new Map(
        byPost.map(post => [post.postId, publicationIdentityLabel(post.lead)] as const)
    )

    return (
        <Dialog open={open} onOpenChange={handleClose}>
            <DialogContent>
                <DialogHeader>
                    <DialogTitle>
                        {m.queue_bulk_edit_title({
                            count: formatMessageNumber(byPost.length),
                        })}
                    </DialogTitle>
                </DialogHeader>
                {outcome === null ? (
                    <div className="grid max-h-[60vh] gap-4 overflow-y-auto">
                        <p
                            className="text-sm font-medium"
                            data-bulk-edit-diff="true"
                            aria-live="polite">
                            {diffLine}
                        </p>
                        {postDiffs.length > 0 && hasChanges ? (
                            <div data-bulk-edit-post-diffs="true">
                                <ul className="grid gap-1 text-sm">
                                    {diffPreview.shown.map(diff => (
                                        <li
                                            className="flex min-w-0 items-baseline gap-1.5"
                                            data-bulk-edit-post-diff={diff.postId}
                                            data-bulk-edit-post-changes={
                                                diff.changes ? 'true' : 'false'
                                            }
                                            key={diff.postId}>
                                            <span className="min-w-0 truncate text-foreground">
                                                {postTitleByPostId.get(diff.postId) ?? diff.postId}
                                            </span>
                                            <span className="min-w-0 shrink-0 text-muted-foreground">
                                                — {diff.line}
                                            </span>
                                        </li>
                                    ))}
                                </ul>
                                {diffPreview.hidden > 0 ? (
                                    <p
                                        className="mt-1 text-xs text-muted-foreground"
                                        data-bulk-edit-posts-hidden={diffPreview.hidden}>
                                        {m.queue_bulk_edit_more_posts({
                                            count: diffPreview.hidden,
                                        })}
                                    </p>
                                ) : null}
                            </div>
                        ) : null}
                        {refusedPreview.length > 0 ? (
                            <div data-bulk-edit-refused-preview="true">
                                <p className="text-sm font-medium">
                                    {m.queue_bulk_edit_cannot_title()}
                                </p>
                                <ul className="mt-1 grid gap-1 text-sm text-muted-foreground">
                                    {refusedPreview.map(post => (
                                        <li key={post.postId}>
                                            {publicationIdentityLabel(post.lead)} —{' '}
                                            {reasonMessage(post.refusal ?? 'invalid_state')}
                                        </li>
                                    ))}
                                </ul>
                            </div>
                        ) : null}
                        <fieldset className="grid gap-2">
                            <legend className="text-sm font-medium">
                                {m.queue_bulk_edit_tags_label()}
                            </legend>
                            {addableTags.length > 0 ? (
                                <div className="flex flex-wrap items-center gap-1.5">
                                    <span className="w-14 shrink-0 text-xs text-muted-foreground">
                                        {m.queue_bulk_edit_add_label()}
                                    </span>
                                    <span
                                        className="flex flex-wrap gap-1.5"
                                        data-bulk-edit-add-tags="true">
                                        {addableTags.map(tag => (
                                            <ToggleChip
                                                key={tag.id}
                                                active={addTagIds.has(tag.id)}
                                                dataAttribute={`add-tag:${tag.id}`}
                                                onToggle={() =>
                                                    toggle(setAddTagIds, setRemoveTagIds, tag.id)
                                                }>
                                                {tag.name}
                                            </ToggleChip>
                                        ))}
                                    </span>
                                </div>
                            ) : null}
                            {removableTags.length > 0 ? (
                                <div className="flex flex-wrap items-center gap-1.5">
                                    <span className="w-14 shrink-0 text-xs text-muted-foreground">
                                        {m.queue_bulk_edit_remove_label()}
                                    </span>
                                    <span
                                        className="flex flex-wrap gap-1.5"
                                        data-bulk-edit-remove-tags="true">
                                        {removableTags.map(tag => (
                                            <ToggleChip
                                                key={tag.id}
                                                active={removeTagIds.has(tag.id)}
                                                dataAttribute={`remove-tag:${tag.id}`}
                                                onToggle={() =>
                                                    toggle(setRemoveTagIds, setAddTagIds, tag.id)
                                                }>
                                                {tag.name}
                                            </ToggleChip>
                                        ))}
                                    </span>
                                </div>
                            ) : null}
                        </fieldset>
                        <fieldset className="grid gap-2">
                            <legend className="text-sm font-medium">
                                {m.queue_bulk_edit_channels_label()}
                            </legend>
                            {addableChannels.length > 0 ? (
                                <div className="flex flex-wrap items-center gap-1.5">
                                    <span className="w-14 shrink-0 text-xs text-muted-foreground">
                                        {m.queue_bulk_edit_add_label()}
                                    </span>
                                    <span
                                        className="flex flex-wrap gap-1.5"
                                        data-bulk-edit-add-channels="true">
                                        {addableChannels.map(channel => (
                                            <ToggleChip
                                                key={channel.id}
                                                active={addChannelIds.has(channel.id)}
                                                dataAttribute={`add-channel:${channel.id}`}
                                                onToggle={() =>
                                                    toggle(
                                                        setAddChannelIds,
                                                        setRemoveChannelIds,
                                                        channel.id
                                                    )
                                                }>
                                                {channel.name}
                                            </ToggleChip>
                                        ))}
                                    </span>
                                </div>
                            ) : null}
                            {removableChannels.length > 0 ? (
                                <div className="flex flex-wrap items-center gap-1.5">
                                    <span className="w-14 shrink-0 text-xs text-muted-foreground">
                                        {m.queue_bulk_edit_remove_label()}
                                    </span>
                                    <span
                                        className="flex flex-wrap gap-1.5"
                                        data-bulk-edit-remove-channels="true">
                                        {removableChannels.map(channel => (
                                            <ToggleChip
                                                key={channel.id}
                                                active={removeChannelIds.has(channel.id)}
                                                dataAttribute={`remove-channel:${channel.id}`}
                                                onToggle={() =>
                                                    toggle(
                                                        setRemoveChannelIds,
                                                        setAddChannelIds,
                                                        channel.id
                                                    )
                                                }>
                                                {channel.name}
                                            </ToggleChip>
                                        ))}
                                    </span>
                                </div>
                            ) : null}
                        </fieldset>
                        <div className="grid gap-2">
                            <label className="flex items-center gap-2 text-sm font-medium">
                                <input
                                    type="checkbox"
                                    checked={shiftEnabled}
                                    onChange={event => setShiftEnabled(event.target.checked)}
                                    data-bulk-edit-shift-toggle="true"
                                />
                                {m.queue_bulk_edit_shift_label()}
                            </label>
                            {shiftEnabled ? (
                                <div className="flex flex-wrap items-center gap-2">
                                    <Input
                                        aria-label={m.calendar_move_amount()}
                                        className="w-16"
                                        type="number"
                                        min="1"
                                        step="1"
                                        value={shiftAmount}
                                        onChange={event => setShiftAmount(event.target.value)}
                                        disabled={applying}
                                    />
                                    <Select
                                        value={shiftUnit}
                                        onValueChange={value => {
                                            if (value) setShiftUnit(value as 'hours' | 'days')
                                        }}>
                                        <SelectTrigger
                                            aria-label={m.calendar_move_unit()}
                                            className="w-auto"
                                            disabled={applying}>
                                            <SelectValue>
                                                {shiftUnit === 'hours'
                                                    ? m.calendar_move_hours()
                                                    : m.calendar_move_days()}
                                            </SelectValue>
                                        </SelectTrigger>
                                        <SelectContent>
                                            <SelectItem value="hours">
                                                {m.calendar_move_hours()}
                                            </SelectItem>
                                            <SelectItem value="days">
                                                {m.calendar_move_days()}
                                            </SelectItem>
                                        </SelectContent>
                                    </Select>
                                    <Select
                                        value={String(shiftDirection)}
                                        onValueChange={value => {
                                            if (value) setShiftDirection(Number(value))
                                        }}>
                                        <SelectTrigger
                                            aria-label={m.calendar_move_direction()}
                                            className="w-auto"
                                            disabled={applying}>
                                            <SelectValue>
                                                {shiftDirection === 1
                                                    ? m.calendar_move_forward()
                                                    : m.calendar_move_back()}
                                            </SelectValue>
                                        </SelectTrigger>
                                        <SelectContent>
                                            <SelectItem value="1">
                                                {m.calendar_move_forward()}
                                            </SelectItem>
                                            <SelectItem value="-1">
                                                {m.calendar_move_back()}
                                            </SelectItem>
                                        </SelectContent>
                                    </Select>
                                </div>
                            ) : null}
                        </div>
                    </div>
                ) : (
                    <div className="grid gap-3" data-bulk-edit-outcome="true">
                        <p className="text-sm">
                            {m.queue_bulk_edit_applied_message({
                                count: outcome.appliedPostIds.length,
                            })}
                        </p>
                        {outcome.refused.length > 0 ? (
                            <div>
                                <p className="text-sm font-medium">
                                    {m.queue_bulk_edit_cannot_title()}
                                </p>
                                <ul className="mt-1 grid gap-1 text-sm text-muted-foreground">
                                    {outcome.refused.map(refusal => (
                                        <li key={refusal.postId}>
                                            {outcomeTitleByPostId.get(refusal.postId) ??
                                                refusal.postId}{' '}
                                            — {reasonMessage(refusal.code)}
                                        </li>
                                    ))}
                                </ul>
                            </div>
                        ) : null}
                    </div>
                )}
                <DialogFooter>
                    <Button
                        type="button"
                        variant="ghost"
                        onClick={() => handleClose(false)}
                        disabled={applying}>
                        {outcome === null ? m.common_cancel() : m.queue_bulk_edit_done_label()}
                    </Button>
                    {outcome === null ? (
                        <Button
                            type="button"
                            data-bulk-edit-apply="true"
                            disabled={
                                !hasChanges ||
                                eligible.length === 0 ||
                                applying ||
                                (shiftEnabled && !shiftValid)
                            }
                            onClick={() => void handleApply()}>
                            {m.queue_bulk_edit_submit()}
                        </Button>
                    ) : null}
                </DialogFooter>
            </DialogContent>
        </Dialog>
    )
}
