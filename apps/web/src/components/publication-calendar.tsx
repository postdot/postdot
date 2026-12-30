import { TZDate } from '@date-fns/tz'
import { Button } from '@postdot/ui/components/button'
import { IconButton } from '@postdot/ui/components/icon-button'
import { Kbd } from '@postdot/ui/components/kbd'
import { Popover, PopoverContent, PopoverTrigger } from '@postdot/ui/components/popover'
import { toast } from '@postdot/ui/components/toast'
import { cn } from '@postdot/ui/lib/utils'
import { AltArrowLeftIcon } from '@solar-icons/react/linear/alt-arrow-left'
import { AltArrowRightIcon } from '@solar-icons/react/linear/alt-arrow-right'
import { CheckIcon } from '@solar-icons/react/linear/check'
import { ClipboardCheckIcon } from '@solar-icons/react/linear/clipboard-check'
import { DangerTriangleIcon } from '@solar-icons/react/linear/danger-triangle'
import type { RegisterableHotkey } from '@tanstack/hotkeys'
import { useHotkeys } from '@tanstack/react-hotkeys'
import { useQueries } from '@tanstack/react-query'
import { useNavigate, useRouterState } from '@tanstack/react-router'
import { format } from 'date-fns'
import { enUS, type Locale } from 'date-fns/locale'
import {
    lazy,
    Suspense,
    useCallback,
    useEffect,
    useLayoutEffect,
    useMemo,
    useRef,
    useState,
    type MouseEvent,
    type ComponentType,
    type RefObject,
} from 'react'

import {
    dueStateLabel,
    publicationStateLabel,
    type PublicationState,
} from '@/components/dashboard-publication-parts'
import { EmptyState } from '@/components/empty-state'
import { ChannelAvatar } from '@/components/identity-visuals'
import { ManualPublishConfirmDialog } from '@/components/manual-publish-confirm-dialog'
import {
    CalendarStatusGlyph,
    calendarEntryPlanned,
    calendarEntryStatus,
    PublicationEntryMenu,
    PublicationHoverCard,
} from '@/components/publication-calendar-entry'
import type { CalendarSettleFlight } from '@/components/publication-calendar-settle'
import {
    entryIsMovable,
    entryIsRecurring,
    PublicationRecurringMoveDialog,
    type CalendarMoveScope,
} from '@/components/publication-recurring-move-dialog'
import type { EventCalendarDragState } from '@/components/reui/event-calendar/event-calendar-types'

const PublicationMoveToDialog = lazy(() =>
    import('@/components/publication-calendar-move-dialogs').then(module => ({
        default: module.PublicationMoveToDialog,
    }))
)
import {
    EventCalendar,
    type EventCalendarApi,
    useEventCalendarNavigation,
    useEventCalendarOccurrences,
    useEventCalendarSelector,
    useEventCalendarSettings,
    useEventCalendarView,
    type EventCalendarRenderEventProps,
} from '@/components/reui/event-calendar/event-calendar'
import { EventCalendarMonthView } from '@/components/reui/event-calendar/event-calendar-month-view'
import { EventCalendarTimeGrid } from '@/components/reui/event-calendar/event-calendar-time-grid'
import type {
    CalendarEvent,
    CalendarView,
    EventCalendarOccurrence,
    EventCalendarProposedUpdate,
    EventCalendarSlotInfo,
} from '@/components/reui/event-calendar/event-calendar-types'
import { api, type Channel, type ChannelOccupancy, type PublicationSummary } from '@/lib/api'
import { defaultTimeOn } from '@/lib/calendar-default-time'
import {
    calendarMoveCadenceWarnings,
    calendarMoveSlotChannels,
    type CalendarCadenceRules,
} from '@/lib/calendar-drag-preview'
import { getLoadedDateFnsLocale, loadDateFnsLocale } from '@/lib/date-fns-locale-loader'
import {
    formatProjectDateTime,
    formatProjectTime,
    getZonedDateTimeParts,
    parseDateTimeLocal,
} from '@/lib/date-time'
import {
    calendarForLocale,
    civilMonthCursor,
    createDateTimeFormatter,
    formatCivilCalendarDate,
    formatNumber,
    formatYear,
    getCivilCalendarParts,
    normalizeLocaleDigits,
    usesTwelveHourClock,
    WEEKDAY_LABEL_FORMAT,
} from '@/lib/format'
import { formatMessageNumber } from '@/lib/message-number'
import { useProjectPublicationActions } from '@/lib/project-publication-actions'
import { formatCalendarTitle } from '@/lib/publication-calendar'
import { toDateKey } from '@/lib/publication-calendar'
import {
    groupPublicationCalendarEvents,
    type PublicationCalendarEventData,
    toOccupancyCalendarEvents,
    isPublicationCalendarView,
    type PublicationCalendarView,
    toPublicationCalendarEvents,
} from '@/lib/publication-calendar-events'
import { needsManualPublishConfirmation } from '@/lib/publication-lifecycle'
import { channelOrderOf } from '@/lib/publication-order'
import { useReducedMotion } from '@/lib/use-reduced-motion'
import * as m from '@/paraglide/messages.js'

// The quick view draws the selected channel with its full platform preview,
// which pulls in the provider registry. It opens only on an entry click, so
// it stays out of the calendar route's first-load bundle until then.
const PublicationCalendarPreview = lazy(() =>
    import('@/components/publication-calendar-preview').then(module => ({
        default: module.PublicationCalendarPreview,
    }))
)
const CALENDAR_VIEWS: CalendarView[] = ['month', 'week', 'day', 'agenda']
const MOBILE_CALENDAR_QUERY = '(max-width: 47.999rem)'
/** Fallback gap under the grid, for a page that carries no bottom padding of its own. */
const MONTH_BOTTOM_GAP_REM = 1.5
/**
 * From tablet width up a month never shrinks below six rows that each hold one entry and the
 * day's remaining count: on a short window the page scrolls under the sticky toolbar instead
 * of turning every day into a bare counter (C3).
 */
const MONTH_MIN_HEIGHT_REM = 40
/**
 * A phone cell is a few characters wide, so a chip there is a stub: the month keeps the window
 * it is given instead, and the agenda remains the phone's reading mode (PUB-01).
 */
const MONTH_NARROW_MIN_HEIGHT_REM = 16
// A publication is a moment, not a span: entries move, they never stretch.
const CALENDAR_INTERACTIONS = {
    drag: true,
    resize: false,
    selectSlot: false,
} as const
const CALENDAR_VIEW_SHORTCUTS = {
    agenda: 'A',
    day: 'D',
    days: '5',
    month: 'M',
    resource: 'G',
    week: 'W',
} satisfies Record<CalendarView, RegisterableHotkey>

type ChannelIdentity = Pick<Channel, 'id' | 'name' | 'profileId'>

function entryPublications(data: PublicationCalendarEventData | undefined) {
    return data?.occupancy === undefined ? (data?.publications ?? []) : []
}

/**
 * The cursor a month-jump lands on: noon on the first day of the month, built in
 * the project's zone, the same civil shape a calendar URL date carries. The grid
 * reads its month in that zone, so a cursor built anywhere else is read back one
 * month off — midnight of the 1st in a browser east of the project is still the
 * previous month there, which is how picking one month opened the one before it
 * (QA2A-1). Noon keeps the civil day stable through a zone that moves its clocks
 * at midnight.
 */
export function monthJumpCursor(year: number, month: number, timeZone: string): Date {
    return new TZDate(year, month, 1, 12, timeZone)
}

type EntryMark = 'due' | 'failed' | 'published'

/**
 * The marks an entry can carry, in the urgency order `calendarEntryStatus` picks
 * one by, each with the state word its glyph already gives screen readers, so the
 * legend under the grid and the marks in it say the same thing (QA1A-28).
 */
const CALENDAR_MARKS: readonly {
    readonly Icon: typeof CheckIcon
    readonly state: PublicationState
    readonly status: EntryMark
    readonly tone: string
}[] = [
    { Icon: DangerTriangleIcon, state: 'failed', status: 'failed', tone: 'text-state-failed' },
    { Icon: ClipboardCheckIcon, state: 'scheduled', status: 'due', tone: 'text-state-attention' },
    { Icon: CheckIcon, state: 'published', status: 'published', tone: 'text-state-published' },
]

/** What the marks in a month cell mean, named once under the grid. */
function CalendarMarksLegend({ marks }: { readonly marks: ReadonlySet<EntryMark> }) {
    if (marks.size === 0) return null
    return (
        <div
            className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[0.6875rem] text-muted-foreground"
            data-calendar-marks="true">
            <span className="font-medium">{m.calendar_marks_heading()}</span>
            {CALENDAR_MARKS.filter(mark => marks.has(mark.status)).map(mark => (
                <span className="inline-flex items-center gap-1" key={mark.status}>
                    <mark.Icon aria-hidden="true" className={cn('size-3.5', mark.tone)} />
                    {/* The due mark asks for a person: "Scheduled" is what every entry already is. */}
                    {mark.status === 'due' ? dueStateLabel() : publicationStateLabel(mark.state)}
                </span>
            ))}
        </div>
    )
}

export function PublicationCalendar({
    extractDays,
    filterControl,
    filterSummary,
    channels = [],
    duePublicationIds,
    hideEmptyState = false,
    loading,
    locale,
    calendarDate,
    initialView,
    onSelectedPublicationIdsChange,
    onReschedule,
    occupancy = [],
    projectId,
    publications,
    readOnly = false,
    selectedPublicationIds,
    timeZone,
}: {
    readonly extractDays?: number
    readonly filterControl?: React.ReactNode
    /** Conditions in force, shown on their own line under the toolbar. */
    readonly filterSummary?: React.ReactNode
    /** This project's channels, to show each publication's channel mark and name. */
    readonly channels?: readonly ChannelIdentity[]
    readonly duePublicationIds: ReadonlySet<string>
    /**
     * The page already says the project has no publications. The agenda keeps its
     * controls and drops its own empty illustration, so one message stands; the
     * month, week and day grids stay, because the grid is the surface itself.
     */
    readonly hideEmptyState?: boolean
    readonly loading: boolean
    readonly locale: string
    readonly calendarDate: Date
    readonly initialView?: PublicationCalendarView
    readonly onSelectedPublicationIdsChange: (publicationIds: readonly string[]) => void
    /**
     * Move scheduled or planned publications to new times, one time per publication.
     * Without it, entries cannot be dragged. A recurring move carries the scope
     * the person chose on drop.
     */
    readonly onReschedule?: (
        scheduledTimes: Readonly<Record<string, number>>,
        options?: { readonly recurrenceScope?: CalendarMoveScope }
    ) => Promise<boolean>
    /** Time other projects already use on this project's shared channels. */
    readonly occupancy?: readonly ChannelOccupancy[]
    readonly projectId: string
    readonly publications: readonly PublicationSummary[]
    /**
     * Viewer mode: consultation stays identical, but the create entry points
     * and the selection entry point that drives bulk mutations are withheld
     * because the server refuses them for this role.
     */
    readonly readOnly?: boolean
    readonly selectedPublicationIds: ReadonlySet<string>
    readonly timeZone: string
}) {
    const navigate = useNavigate({ from: '/dashboard/projects/$projectId/calendar' })
    const channelsById = useMemo(
        () => new Map(channels.map(channel => [channel.id, channel])),
        [channels]
    )
    const channelOrder = useMemo(() => channelOrderOf(channels), [channels])
    // Empty queue slots draw as quiet placeholders in the day and week grids
    // (0.8 candidate 1). Their cadence reads share the dialog's cache keys;
    // a channel without slots simply offers none.
    const slotQueries = useQueries({
        queries: channels.map(channel => ({
            queryKey: ['channel-cadence', undefined, projectId, channel.id],
            queryFn: () => api.getChannelCadence(projectId, channel.id),
            enabled: !readOnly && channels.length > 0,
            staleTime: Number.POSITIVE_INFINITY,
            retry: 1,
        })),
    })
    const slotPlaceholders = useMemo(() => {
        if (readOnly) return []
        const occupied = new Set<string>()
        for (const publication of publications) {
            if (
                publication.state === 'scheduled' ||
                publication.state === 'ready' ||
                publication.state === 'publishing' ||
                publication.state === 'published'
            ) {
                const at = publication.scheduledAt ?? publication.publishedAt
                if (at !== null) occupied.add(`${publication.channelId}:${at}`)
            }
        }
        const now = Date.now()
        const horizon = now + 40 * 86400000
        const placeholders: { channelId: string; at: number }[] = []
        channels.forEach((channel, index) => {
            const rules = slotQueries[index]?.data?.rules
            if (rules === null || rules === undefined || rules.slots.length === 0) return
            const zone = rules.timeZone
            const start = getZonedDateTimeParts(now - 86400000, zone)
            const startCivil = Date.UTC(start.year, start.month - 1, start.day)
            const byWeekday = new Map<number, number[]>()
            for (const slot of rules.slots) {
                const minutes = byWeekday.get(slot.weekday) ?? []
                minutes.push(slot.minuteOfDay)
                byWeekday.set(slot.weekday, minutes)
            }
            for (let offset = 0; offset <= 41; offset++) {
                const civil = new Date(startCivil + offset * 86400000)
                const minutesOfDay = byWeekday.get(civil.getUTCDay())
                if (minutesOfDay === undefined) continue
                for (const minuteOfDay of minutesOfDay) {
                    const local = `${civil.getUTCFullYear()}-${String(civil.getUTCMonth() + 1).padStart(2, '0')}-${String(civil.getUTCDate()).padStart(2, '0')}T${String(Math.floor(minuteOfDay / 60)).padStart(2, '0')}:${String(minuteOfDay % 60).padStart(2, '0')}`
                    const at = parseDateTimeLocal(local, zone)
                    if (typeof at !== 'number' || at <= now || at > horizon) continue
                    if (occupied.has(`${channel.id}:${at}`)) continue
                    placeholders.push({ channelId: channel.id, at })
                }
            }
        })
        return placeholders
    }, [channels, publications, readOnly, slotQueries])
    // The same cadence reads the slot rows use, keyed for the drag preview:
    // limits and slots in one place, fetched once.
    const rulesByChannel = useMemo(() => {
        const rules = new Map<string, CalendarCadenceRules>()
        channels.forEach((channel, index) => {
            const channelRules = slotQueries[index]?.data?.rules
            if (channelRules !== null && channelRules !== undefined)
                rules.set(channel.id, channelRules)
        })
        return rules
    }, [channels, slotQueries])
    const occupancyEvents = useMemo(
        () =>
            toOccupancyCalendarEvents(occupancy, item => {
                const channel = channelsById.get(item.channelId)?.name ?? ''
                return item.project === null
                    ? m.calendar_occupied({ channel })
                    : `${item.project.title ?? m.calendar_occupied({ channel })}, ${item.project.name}`
            }),
        [channelsById, occupancy]
    )
    const activeDateLocale = calendarLocale(locale)
    const calendarSystem = calendarForLocale(locale)
    // Seed synchronously from the already-loaded locale (the loader preloads
    // at module load), so a French reader never sees an English calendar frame.
    const [dateFnsLocale, setDateFnsLocale] = useState<Locale>(
        () => getLoadedDateFnsLocale(activeDateLocale) ?? enUS
    )
    useEffect(() => {
        let live = true
        void loadDateFnsLocale(activeDateLocale).then(loadedLocale => {
            if (live) setDateFnsLocale(loadedLocale)
        })
        return () => {
            live = false
        }
    }, [activeDateLocale])
    const i18n = useMemo(() => createCalendarI18n(locale, timeZone), [locale, timeZone])
    const [previewPublicationId, setPreviewPublicationId] = useState<string | null>(null)
    // Mount the lazy preview only after the first open; keeping it mounted
    // afterwards preserves the dialog's own open and close behaviour.
    const [previewActivated, setPreviewActivated] = useState(false)
    useEffect(() => {
        if (previewPublicationId !== null) setPreviewActivated(true)
    }, [previewPublicationId])
    const [confirmPublicationId, setConfirmPublicationId] = useState<string | null>(null)
    const [selectionMode, setSelectionModeState] = useState(false)
    // The click that follows a menu Select lands before React re-renders: the ref is
    // the synchronous twin of the state (PUB-17).
    const selectionModeRef = useRef(false)
    const setSelectionMode = useCallback((enabled: boolean) => {
        selectionModeRef.current = enabled
        setSelectionModeState(enabled)
        if (enabled) setPreviewPublicationId(null)
    }, [])
    const calendarShellRef = useRef<HTMLDivElement>(null)
    const isNarrow = useNarrowCalendar(calendarShellRef)
    const calendarApiRef = useRef<EventCalendarApi<PublicationCalendarEventData> | null>(null)
    const todayKey = toDateKey(new Date(), timeZone)
    const viewPreference = initialView ?? 'auto'
    const view =
        extractDays !== undefined
            ? 'agenda'
            : viewPreference === 'auto'
              ? isNarrow
                  ? 'agenda'
                  : 'month'
              : viewPreference
    // Every view stands for a day column, so a post's channels share one entry in all of them,
    // at their earliest channel's time; the hover card gives each channel its own time.
    // C3: the month takes the height the window leaves it, once, and keeps it.
    const monthHeight = useViewportHeight(
        calendarShellRef,
        view === 'month',
        isNarrow ? MONTH_NARROW_MIN_HEIGHT_REM : MONTH_MIN_HEIGHT_REM
    )
    // A dropped entry stays where it was dropped while the move is saved, instead of jumping
    // back until the refreshed list arrives.
    const [movedTimes, setMovedTimes] = useState<ReadonlyMap<string, number>>(new Map())
    // M1: a committed drop settles into its slot instead of jumping. The
    // settle ghost lives in a lazily loaded chunk (it carries the Motion
    // runtime), prefetched on idle so the first drop already has it; until
    // the chunk arrives, drops settle instantly, as before.
    const reduceMotion = useReducedMotion()
    const [SettleComponent, setSettleComponent] = useState<ComponentType<{
        flight: CalendarSettleFlight
        onDone: (id: number) => void
    }> | null>(null)
    const [pendingSettle, setPendingSettle] = useState<{
        key: string
        fromRect: DOMRect
    } | null>(null)
    const [settleFlight, setSettleFlight] = useState<CalendarSettleFlight | null>(null)
    const settlingChipRef = useRef<HTMLElement | null>(null)
    const activeFlightIdRef = useRef(0)
    const nextFlightIdRef = useRef(1)
    useEffect(() => {
        let live = true
        const load = () =>
            import('@/components/publication-calendar-settle').then(module => {
                if (live) setSettleComponent(() => module.PublicationCalendarSettle)
            })
        const idle =
            typeof window.requestIdleCallback === 'function'
                ? window.requestIdleCallback(load, { timeout: 2000 })
                : window.setTimeout(load, 2000)
        return () => {
            live = false
            if (typeof window.cancelIdleCallback === 'function') window.cancelIdleCallback(idle)
            else window.clearTimeout(idle)
        }
    }, [])
    const handleMoveSettled = useCallback(
        (info: {
            occurrence: EventCalendarOccurrence<PublicationCalendarEventData>
            start: Date
            fromRect: DOMRect
        }) => {
            if (reduceMotion || SettleComponent === null) return
            // The occurrence re-keys to its new start on commit; the chip is
            // measured under that key once the moved entry has rendered. The
            // start arrives as a TZDate, whose toISOString renders +00:00;
            // occurrence keys use the plain-Date Z form, so normalize first.
            setPendingSettle({
                key: `${info.occurrence.event.id}::${new Date(info.start.getTime()).toISOString()}`,
                fromRect: info.fromRect,
            })
        },
        [reduceMotion, SettleComponent]
    )
    // Release the hidden chip and drop the flight, whatever state the gesture
    // left. The chip already sits in its laid-out slot (the commit rendered it
    // there), so restoring its opacity puts the card back at rest with no
    // residual transform, by any path the gesture took.
    const finishSettle = useCallback(() => {
        settlingChipRef.current?.style.removeProperty('opacity')
        settlingChipRef.current = null
        activeFlightIdRef.current = 0
        setSettleFlight(null)
    }, [])
    useLayoutEffect(() => {
        if (pendingSettle === null || SettleComponent === null) return
        const chip =
            calendarShellRef.current?.querySelector<HTMLElement>(
                `[data-event-key="${CSS.escape(pendingSettle.key)}"]`
            ) ?? null
        if (chip === null) {
            setPendingSettle(null)
            return
        }
        // A previous flight may still be running: release its chip first so a
        // fast second drop never leaves the first card hidden mid-column.
        finishSettle()
        const toRect = chip.getBoundingClientRect()
        const id = nextFlightIdRef.current++
        settlingChipRef.current = chip
        activeFlightIdRef.current = id
        chip.style.opacity = '0'
        setSettleFlight({ id, fromRect: pendingSettle.fromRect, toRect, content: chip })
        setPendingSettle(null)
    }, [pendingSettle, SettleComponent, finishSettle])
    const handleSettleDone = useCallback(
        (id: number) => {
            // A superseded flight's ghost can still report done; only the live
            // flight may release its chip.
            if (id !== activeFlightIdRef.current) return
            finishSettle()
        },
        [finishSettle]
    )
    // A new gesture anywhere in the calendar finishes any settle still in
    // flight before the drag starts, so a re-grab during the spring never
    // fights a running flight or strands its hidden chip.
    const handleCalendarPointerDown = useCallback(() => {
        if (activeFlightIdRef.current !== 0) finishSettle()
    }, [finishSettle])
    useEffect(() => {
        // Leaving mid-flight unmounts the ghost without a done report; the
        // hidden chip must not stay hidden if the calendar outlives it.
        return () => {
            settlingChipRef.current?.style.removeProperty('opacity')
            settlingChipRef.current = null
        }
    }, [])
    // The undo offer belongs to the move that produced it (QA 0.8.0 P3): it goes
    // when it is taken, and it goes when the reader leaves for another page, so a
    // spent Undo never sits there inviting a second, meaningless click.
    const moveToast = useRef<string | null>(null)
    const retireMoveToast = useCallback(() => {
        if (moveToast.current === null) return
        toast.close(moveToast.current)
        moveToast.current = null
    }, [])
    const pathname = useRouterState({ select: state => state.location.pathname })
    useEffect(() => {
        retireMoveToast()
    }, [pathname, retireMoveToast])
    useEffect(() => {
        // Leaving the calendar retires the offer too: a page a reader has left
        // cannot take the undo back.
        return retireMoveToast
    }, [retireMoveToast])
    // Cancelled work leaves the plan, as in the Queue, where it waits under its own filter.
    const livePublications = useMemo(
        () => publications.filter(publication => publication.state !== 'cancelled'),
        [publications]
    )
    const shownPublications = useMemo(
        () =>
            movedTimes.size === 0
                ? livePublications
                : livePublications.map(publication => {
                      const scheduledAt = movedTimes.get(publication.id)
                      return scheduledAt === undefined
                          ? publication
                          : { ...publication, scheduledAt }
                  }),
        [livePublications, movedTimes]
    )
    const draggable = !readOnly && onReschedule !== undefined
    const publicationEvents = useMemo(
        () =>
            groupPublicationCalendarEvents(
                toPublicationCalendarEvents(shownPublications, duePublicationIds, channelOrder),
                timeZone
            ).map(event => ({
                ...event,
                // Only work still waiting for its time can move; drafts have no time yet and
                // published, failed or cancelled work keeps the time it happened. A planned
                // post moves too and stays planned.
                readOnly: !draggable || !entryIsMovable(event.data?.publications ?? []),
            })),
        [channelOrder, draggable, duePublicationIds, shownPublications, timeZone]
    )
    const showMovedTimes = useCallback((times: Readonly<Record<string, number>>) => {
        setMovedTimes(current => new Map([...current, ...Object.entries(times)]))
    }, [])
    const forgetMovedTimes = useCallback((ids: readonly string[]) => {
        setMovedTimes(current => {
            const remaining = new Map(current)
            for (const id of ids) remaining.delete(id)
            return remaining
        })
    }, [])
    // A dropped recurring post waits here for its scope choice; the entry already
    // sits at its new time, and cancelling the choice puts it back.
    const [pendingRecurringMove, setPendingRecurringMove] = useState<{
        readonly members: readonly PublicationSummary[]
        readonly next: Record<string, number>
        readonly previous: Record<string, number>
    } | null>(null)
    const [moveToMembers, setMoveToMembers] = useState<readonly PublicationSummary[] | null>(null)
    const applyMove = useCallback(
        (
            members: readonly PublicationSummary[],
            next: Record<string, number>,
            previous: Record<string, number>,
            recurrenceScope?: CalendarMoveScope
        ) => {
            if (onReschedule === undefined) return
            const ids = members.map(publication => publication.id)
            showMovedTimes(next)
            void onReschedule(next, { recurrenceScope })
                .then(moved => {
                    forgetMovedTimes(ids)
                    if (!moved) return
                    retireMoveToast()
                    moveToast.current = toast.add({
                        actionProps: {
                            children: m.common_undo(),
                            onClick: () => {
                                retireMoveToast()
                                showMovedTimes(previous)
                                // Undo restores the time and clears any anchor the
                                // move set, so the chain follows the restored time.
                                void onReschedule(previous, {
                                    recurrenceScope: 'following',
                                }).finally(() => forgetMovedTimes(ids))
                            },
                        },
                        timeout: 10_000,
                        title: m.calendar_moved({
                            time: formatProjectDateTime(
                                Math.min(...Object.values(next)),
                                timeZone,
                                locale
                            ),
                        }),
                        type: 'success',
                    })
                })
                .catch(() => {
                    // A rejected save must not leave the entry frozen at its
                    // dropped time: the optimistic override goes whatever the
                    // outcome, so the card returns to its laid-out slot.
                    forgetMovedTimes(ids)
                })
        },
        [forgetMovedTimes, locale, onReschedule, retireMoveToast, showMovedTimes, timeZone]
    )
    const moveEntry = useCallback(
        (update: EventCalendarProposedUpdate<PublicationCalendarEventData>) => {
            const members = entryPublications(update.event.data)
            const shift = update.start.getTime() - update.event.start.getTime()
            if (onReschedule === undefined || members.length === 0 || shift === 0) return false
            // A post sent to several channels moves as one: every channel keeps its offset.
            const previous = Object.fromEntries(
                members.map(publication => [publication.id, publication.scheduledAt ?? 0])
            )
            const next = Object.fromEntries(
                members.map(publication => [publication.id, (publication.scheduledAt ?? 0) + shift])
            )
            if (entryIsRecurring(members) !== null) {
                showMovedTimes(next)
                setPendingRecurringMove({ members, next, previous })
                return true
            }
            applyMove(members, next, previous)
            return true
        },
        [applyMove, onReschedule, showMovedTimes]
    )
    // The past is not a destination: a publication dropped there would be due at once.
    const canDropEntry = useCallback(
        (update: EventCalendarProposedUpdate<PublicationCalendarEventData>) => {
            const shift = update.start.getTime() - update.event.start.getTime()
            return entryPublications(update.event.data).every(
                publication => (publication.scheduledAt ?? 0) + shift > Date.now()
            )
        },
        []
    )
    const events = useMemo<CalendarEvent<PublicationCalendarEventData>[]>(
        () => [...publicationEvents, ...occupancyEvents],
        [occupancyEvents, publicationEvents]
    )
    const eventIdsByKey = useMemo(
        () =>
            new Map(
                publicationEvents.map(event => [
                    calendarEventKey(event),
                    (event.data?.publications ?? []).map(publication => publication.id),
                ])
            ),
        [publicationEvents]
    )
    const selectedEventKeys = useMemo(
        () =>
            publicationEvents
                .filter(event =>
                    (event.data?.publications ?? []).some(publication =>
                        selectedPublicationIds.has(publication.id)
                    )
                )
                .map(calendarEventKey),
        [publicationEvents, selectedPublicationIds]
    )
    // QA1A-28: a month chip carries a mark and no word beside it, so the calendar
    // names each mark it is showing, once, under the grid.
    const entryMarks = useMemo(() => {
        const marks = new Set<EntryMark>()
        for (const event of publicationEvents) {
            const members = entryPublications(event.data)
            if (members.length === 0) continue
            const status = calendarEntryStatus(members, duePublicationIds)
            if (status !== null) marks.add(status)
        }
        return marks
    }, [duePublicationIds, publicationEvents])

    const previewGroup = useMemo(() => {
        if (previewPublicationId === null) return []
        const entry = publicationEvents.find(event =>
            (event.data?.publications ?? []).some(item => item.id === previewPublicationId)
        )
        return (
            entry?.data?.publications ??
            publications.filter(publication => publication.id === previewPublicationId)
        )
    }, [previewPublicationId, publicationEvents, publications])
    const openPublication = useCallback(
        (publicationId: string) => {
            void navigate({
                params: { projectId, publicationId },
                search: {
                    date: toDateKey(calendarDate, timeZone),
                    from: 'calendar',
                    view: isPublicationCalendarView(view) ? view : undefined,
                },
                to: '/dashboard/projects/$projectId/publications/$publicationId',
            })
        },
        [calendarDate, navigate, projectId, timeZone, view]
    )
    const openPublicationPreview = useCallback((publicationId: string) => {
        // Selecting and previewing never stack: one surface at a time (PUB-17).
        if (selectionModeRef.current) return
        setPreviewPublicationId(publicationId)
    }, [])
    const createOnDate = useCallback(
        (date: Date, scheduledAt?: Date) => {
            void navigate({
                params: { projectId },
                search: {
                    date: toDateKey(date, timeZone),
                    // A day without a slot gets a sensible future time, never one already past.
                    time: calendarTimeFor(scheduledAt ?? defaultTimeOn(date, timeZone), timeZone),
                },
                to: '/dashboard/projects/$projectId/publications/new',
            })
        },
        [navigate, projectId, timeZone]
    )
    const handleDateChange = useCallback(
        (date: Date) => {
            onSelectedPublicationIdsChange([])
            void navigate({
                params: { projectId },
                replace: true,
                search: previous => ({ ...previous, date: toDateKey(date, timeZone) }),
                to: '/dashboard/projects/$projectId/calendar',
            })
        },
        [navigate, onSelectedPublicationIdsChange, projectId, timeZone]
    )
    const handleViewChange = useCallback(
        (nextView: CalendarView) => {
            if (!isPublicationCalendarView(nextView)) return
            void navigate({
                params: { projectId },
                replace: true,
                search: previous => ({
                    ...previous,
                    date: previous.date ?? toDateKey(calendarDate, timeZone),
                    view: nextView,
                }),
                to: '/dashboard/projects/$projectId/calendar',
            })
        },
        [calendarDate, navigate, projectId, timeZone]
    )
    const handleSlotClick = useCallback(
        (slot: EventCalendarSlotInfo, event: MouseEvent) => {
            const target = event.currentTarget
            if (!readOnly && (slot.view === 'week' || slot.view === 'day')) {
                createOnDate(slot.date, slot.date)
                return
            }
            if (
                !readOnly &&
                target instanceof HTMLElement &&
                target.dataset.slot === 'event-calendar-day-add'
            ) {
                createOnDate(slot.date)
            }
        },
        [createOnDate, readOnly]
    )
    const togglePublicationSelection = useCallback(
        (publicationIds: readonly string[]) => {
            const next = new Set(selectedPublicationIds)
            const allSelected = publicationIds.every(id => next.has(id))
            for (const id of publicationIds) {
                if (allSelected) next.delete(id)
                else next.add(id)
            }
            onSelectedPublicationIdsChange([...next])
        },
        [onSelectedPublicationIdsChange, selectedPublicationIds]
    )
    const {
        error: actionError,
        onConfirmPlanned,
        onPublish,
        onRetryPublication,
        pending: actionPending,
    } = useProjectPublicationActions()
    const entryActions = useMemo<EntryActions>(
        () => ({
            duePublicationIds,
            onConfirmPlanned: publication => void onConfirmPlanned(publication),
            // Future-scheduled manual work confirms first, from the menu as from the
            // queue and the detail page (PUB-22); due work publishes in one click.
            onMarkPublished: publicationId => {
                const target = publications.find(item => item.id === publicationId)
                if (target !== undefined && needsManualPublishConfirmation(target)) {
                    setConfirmPublicationId(publicationId)
                } else {
                    void onPublish(publicationId)
                }
            },
            onMoveTo: publicationsToMove => setMoveToMembers(publicationsToMove),
            onOpen: openPublication,
            onPreview: openPublicationPreview,
            onRetry: publicationId => void onRetryPublication(publicationId),
            onSelect: publicationIds => {
                setSelectionMode(true)
                togglePublicationSelection(publicationIds)
            },
            pending: actionPending,
            readOnly,
        }),
        [
            actionPending,
            duePublicationIds,
            onConfirmPlanned,
            onPublish,
            onRetryPublication,
            openPublication,
            openPublicationPreview,
            publications,
            readOnly,
            togglePublicationSelection,
        ]
    )
    const handleEventClick = useCallback(
        (occurrence: EventCalendarOccurrence<PublicationCalendarEventData>, event: MouseEvent) => {
            const publication = occurrence.event.data?.publication
            if (publication === undefined) return
            if (selectionModeRef.current) {
                event.preventDefault()
                if (calendarApiRef.current === null) {
                    togglePublicationSelection(
                        (occurrence.event.data?.publications ?? [publication]).map(item => item.id)
                    )
                } else {
                    calendarApiRef.current.selectEvent(occurrence.key, { additive: true })
                }
                return
            }
            event.preventDefault()
            openPublicationPreview(publication.id)
        },
        [openPublicationPreview, togglePublicationSelection]
    )
    const renderEvent = useCallback(
        ({ occurrence, view }: EventCalendarRenderEventProps<PublicationCalendarEventData>) => (
            <PublicationEventContent
                actions={entryActions}
                channelsById={channelsById}
                occurrence={occurrence}
                locale={locale}
                timeZone={timeZone}
                view={view}
            />
        ),
        [channelsById, entryActions, locale, timeZone]
    )
    const renderEventTooltip = useCallback(
        ({ occurrence }: { occurrence: EventCalendarOccurrence<PublicationCalendarEventData> }) => {
            const data = occurrence.event.data
            if (data?.publication === undefined) return occurrence.event.title
            const members = data.publications
            return (
                <PublicationHoverCard
                    channelsById={channelsById}
                    duePublicationIds={duePublicationIds}
                    locale={locale}
                    publications={members}
                    timeZone={timeZone}
                />
            )
        },
        [channelsById, duePublicationIds, locale, timeZone]
    )

    // The month grid is measured against the window (C3), so anything rendered inside
    // this surface takes its height from the day cells: a legend row there shortened
    // every cell until its entries fell into "+N more" (web-122). The marks are named
    // under the surface instead, beside the occupied-time note.
    const surface = (
        <div
            className="min-w-0"
            data-calendar="reui"
            onPointerDownCapture={handleCalendarPointerDown}
            ref={calendarShellRef}
            tabIndex={-1}>
            <EventCalendar<PublicationCalendarEventData>
                date={calendarDate}
                // C3: the month fills the viewport instead of growing past the fold; its rows
                // are equal fractions of that height, so no week can push the next one down.
                style={monthHeight === null ? undefined : { height: monthHeight }}
                agendaDayCount={extractDays}
                defaultView="month"
                defaultViewSettings={{
                    nowIndicator: false,
                    weekends: true,
                    weekNumbers: false,
                }}
                events={events}
                fixedWeeks
                i18n={i18n}
                interactions={CALENDAR_INTERACTIONS}
                onEventUpdate={moveEntry}
                canDropEvent={canDropEntry}
                onMoveSettled={handleMoveSettled}
                onDragBlocked={occurrence => {
                    // The drag never started; say why in the entry's own terms.
                    if (readOnly) return
                    const members = entryPublications(occurrence.event.data)
                    if (!members.some(publication => publication.state === 'published')) return
                    toast.add({
                        title: m.calendar_published_move_warning(),
                        type: 'warning',
                    })
                }}
                loading={loading}
                calendarSystem={calendarSystem}
                locale={dateFnsLocale}
                apiRef={calendarApiRef}
                selection={{ eventKeys: selectedEventKeys, slot: null }}
                onDateChange={handleDateChange}
                onEventClick={handleEventClick}
                onSelectionChange={selection => {
                    const nextIds = selection.eventKeys.flatMap(
                        eventKey => eventIdsByKey.get(eventKey) ?? []
                    )
                    onSelectedPublicationIdsChange([...new Set(nextIds)])
                }}
                onSlotClick={handleSlotClick}
                onViewChange={handleViewChange}
                // Only the agenda flows with the page: it is an ordered list. The month and the
                // time grids own their height so the toolbar and the weeks stay in place.
                scrollMode={view === 'agenda' ? 'page' : 'contained'}
                showDayAddButton={!readOnly}
                showOutsideDays
                slotDuration={60}
                timeZone={timeZone}
                view={view}
                // C6: the past recedes into the recessed surface and its number steps back, so
                // today and the future carry the weight. Work still waiting there keeps its
                // own state mark, so an overdue publication does not look like settled work.
                dayClassName={day =>
                    toDateKey(day, timeZone) < todayKey
                        ? '!bg-surface-inset text-muted-foreground'
                        : undefined
                }
                views={CALENDAR_VIEWS}
                weekStartsOn={1}
                renderEvent={renderEvent}
                renderDayColumnBackground={({ day, boundsStartMin, boundsEndMin }) => {
                    if (readOnly || slotPlaceholders.length === 0) return null
                    const dayKey = toDateKey(day, timeZone)
                    const items = slotPlaceholders.filter(
                        placeholder => toDateKey(new Date(placeholder.at), timeZone) === dayKey
                    )
                    if (items.length === 0) return null
                    return (
                        <>
                            {items.map((placeholder, index) => {
                                const parts = getZonedDateTimeParts(placeholder.at, timeZone)
                                const minute = parts.hour * 60 + parts.minute
                                if (minute < boundsStartMin || minute >= boundsEndMin) return null
                                const channelName =
                                    channelsById.get(placeholder.channelId)?.name ??
                                    placeholder.channelId
                                return (
                                    <button
                                        key={`${placeholder.channelId}:${placeholder.at}`}
                                        type="button"
                                        aria-label={m.calendar_slot_compose_label({
                                            time: formatProjectDateTime(
                                                placeholder.at,
                                                timeZone,
                                                locale
                                            ),
                                            channel: channelName,
                                        })}
                                        className="pointer-events-auto absolute inset-x-1 h-4 cursor-pointer"
                                        style={{
                                            top: `calc(var(--ec-hour-height) * ${minute - boundsStartMin} / 60 + ${index * 5}px)`,
                                        }}
                                        onClick={event => {
                                            event.stopPropagation()
                                            const at = new Date(placeholder.at)
                                            createOnDate(at, at)
                                        }}>
                                        <span
                                            aria-hidden="true"
                                            className="block border-t border-dashed border-muted-foreground/50"
                                        />
                                    </button>
                                )
                            })}
                        </>
                    )
                }}
                // Our hover card replaces the browser's title tooltip on every entry.
                eventTooltip={{ delay: 350, side: 'bottom' }}
                renderEventTooltip={renderEventTooltip}
                classNames={{
                    // A quiet "+" that does not compete with the day's entries.
                    dayAddButton:
                        'size-6 rounded-md bg-transparent text-muted-foreground hover:bg-surface-hover hover:text-foreground',
                    eventTooltip:
                        'block w-72 max-w-[calc(100vw-2rem)] rounded-lg border border-border bg-popover p-3 text-popover-foreground shadow-overlay *:data-side:hidden',
                    // Month entries sit inside a subtle card surface with clear spacing so
                    // adjacent posts in the same day cell read as separate items at a glance.
                    event: 'inset-ring-0 !shadow-none !bg-transparent dark:!bg-transparent hover:!bg-surface-hover dark:hover:!bg-surface-hover data-selected:!bg-primary/15 dark:data-selected:!bg-primary/20 data-selected:!inset-ring-primary/55 rounded-sm data-[view=month]:rounded-md data-[view=month]:!bg-(--ec-event-color)/14 hover:data-[view=month]:!bg-(--ec-event-color)/22 dark:data-[view=month]:!bg-(--ec-event-color)/20 dark:hover:data-[view=month]:!bg-(--ec-event-color)/28 data-[view=month]:px-1.5 max-sm:data-[view=month]:px-0.5 data-[view=month]:py-1 has-[[data-calendar-entry-planned]]:outline-1 has-[[data-calendar-entry-planned]]:-outline-offset-1 has-[[data-calendar-entry-planned]]:outline-dashed has-[[data-calendar-entry-planned]]:outline-muted-foreground/50',
                    monthBar: 'px-0.5',
                    monthBarOverlay: 'pt-8',
                    // C3/C5: one hairline grid with equal rows instead of 35 separate tiles.
                    monthBody: 'gap-px',
                    monthCell: '!border-0 rounded-none bg-surface-raised',
                    monthCellContent: 'gap-1 px-1.5 pt-1 max-sm:px-1',
                    monthCellFooter: 'px-1 pt-0.5',
                    monthDayHeader:
                        '!border-0 rounded-none bg-surface-raised px-2 py-1.5 text-muted-foreground',
                    monthDayNumber: '!size-auto !rounded-none px-0.5 font-medium',
                    monthHeader: '!border-0 gap-px',
                    monthRow: '!border-0 gap-px',
                    timeGrid: 'overflow-hidden rounded-lg border border-border bg-surface-raised',
                    // An entry is two lines and its padding (one line on a phone), plus the gap under it: the measure the
                    // grid counts its rows with.
                    monthView:
                        '[--ec-month-bar-h:2.625rem] max-sm:[--ec-month-bar-h:1.625rem] !border !border-border overflow-hidden rounded-lg bg-border',
                    moreIndicator: 'px-1.5 max-sm:px-0.5 leading-4 text-foreground',
                }}>
                {extractDays === undefined ? (
                    <EventCalendarToolbar
                        onSelectionModeChange={enabled => {
                            setSelectionMode(enabled)
                            if (!enabled) onSelectedPublicationIdsChange([])
                        }}
                        filterControl={filterControl}
                        locale={locale}
                        selectionAvailable={!readOnly}
                        selectionMode={selectionMode}
                        selectLabel={m.calendar_select()}
                        shortcutsEnabled={previewPublicationId === null}
                        timeZone={timeZone}
                    />
                ) : null}
                <div className="mb-3 empty:hidden">{filterSummary}</div>
                <CalendarBody
                    actions={entryActions}
                    channelsById={channelsById}
                    hideEmptyState={hideEmptyState}
                    locale={locale}
                    onEventClick={openPublicationPreview}
                    onToggleSelection={togglePublicationSelection}
                    projectId={projectId}
                    selectedPublicationIds={selectedPublicationIds}
                    selectionMode={selectionMode}
                    timeZone={timeZone}
                />
                <PublicationDragPreview
                    channelsById={channelsById}
                    locale={locale}
                    publications={shownPublications}
                    rulesByChannel={rulesByChannel}
                    timeZone={timeZone}
                />
            </EventCalendar>
            {SettleComponent !== null && settleFlight !== null ? (
                <SettleComponent
                    key={settleFlight.id}
                    flight={settleFlight}
                    onDone={handleSettleDone}
                />
            ) : null}
            {pendingRecurringMove !== null ? (
                <PublicationRecurringMoveDialog
                    open
                    cadence={
                        entryIsRecurring(pendingRecurringMove.members)?.recurrence?.cadence ?? {
                            kind: 'interval',
                            intervalDays: 0,
                        }
                    }
                    newTime={formatProjectDateTime(
                        Math.min(...Object.values(pendingRecurringMove.next)),
                        timeZone,
                        locale
                    )}
                    onChoose={scope => {
                        const pending = pendingRecurringMove
                        setPendingRecurringMove(null)
                        applyMove(pending.members, pending.next, pending.previous, scope)
                    }}
                    onOpenChange={open => {
                        if (open) return
                        if (pendingRecurringMove === null) return
                        forgetMovedTimes(
                            pendingRecurringMove.members.map(publication => publication.id)
                        )
                        setPendingRecurringMove(null)
                    }}
                />
            ) : null}
            {moveToMembers === null ? null : (
                <Suspense fallback={null}>
                    <PublicationMoveToDialog
                        open
                        members={moveToMembers}
                        timeZone={timeZone}
                        onOpenChange={open => {
                            if (!open) setMoveToMembers(null)
                        }}
                        onConfirm={(next, previous, scope) => {
                            const members = moveToMembers
                            setMoveToMembers(null)
                            applyMove(members, { ...next }, { ...previous }, scope)
                        }}
                    />
                </Suspense>
            )}
            {previewActivated ? (
                <Suspense fallback={null}>
                    <PublicationCalendarPreview
                        channelsById={channelsById}
                        duePublicationIds={duePublicationIds}
                        group={previewGroup}
                        locale={locale}
                        onOpenChange={setPreviewPublicationId}
                        onOpenPublication={openPublication}
                        projectId={projectId}
                        readOnly={readOnly}
                        timeZone={timeZone}
                    />
                </Suspense>
            ) : null}
            {(() => {
                const target = publications.find(item => item.id === confirmPublicationId)
                return target === undefined ? null : (
                    <ManualPublishConfirmDialog
                        open={confirmPublicationId !== null}
                        error={actionError}
                        onOpenChange={open => {
                            if (!open) setConfirmPublicationId(null)
                        }}
                        publication={target}
                        timeZone={timeZone}
                        onConfirm={externalUrl => onPublish(target.id, externalUrl, true)}
                    />
                )
            })()}
        </div>
    )

    return (
        <div className="min-w-0">
            {surface}
            <CalendarMarksLegend marks={entryMarks} />
        </div>
    )
}

function EventCalendarToolbar({
    filterControl,
    locale,
    onSelectionModeChange,
    selectLabel,
    selectionAvailable,
    selectionMode,
    shortcutsEnabled,
    timeZone,
}: {
    readonly filterControl?: React.ReactNode
    readonly locale: string
    readonly onSelectionModeChange: (enabled: boolean) => void
    readonly selectLabel: string
    readonly selectionAvailable: boolean
    readonly selectionMode: boolean
    readonly shortcutsEnabled: boolean
    readonly timeZone: string
}) {
    const { title, prev, next, today, isToday, date, goTo } = useEventCalendarNavigation()
    const { view, availableViews, setView, dayCount } = useEventCalendarView()
    const settings = useEventCalendarSettings()
    // QA1A-15: a month a person plans for is two clicks away, not ninety-nine. The title
    // itself is the control, so the surface keeps one date control and no extra row.
    const [jumpOpen, setJumpOpen] = useState(false)
    // Null until the stepper is used: the panel then reads the year already in view.
    const [jumpYear, setJumpYear] = useState<number | null>(null)
    // The year field keeps what is being typed, so a far year is typed once instead of
    // stepped through (QA1A-15).
    const [yearDraft, setYearDraft] = useState<string | null>(null)
    // Read in the project's zone, like the title and the grid: the browser's own
    // calendar day is a different day for part of every day (QA2A-1).
    const viewMonth = getZonedDateTimeParts(date.getTime(), settings.timeZone)
    // The jump panel names months in the locale's own calendar system, so a
    // Persian year steps by Persian years and a chosen month opens on its own
    // first day. The Gregorian panel keeps its existing shape and range.
    const calendarSystem = calendarForLocale(locale)
    const civilDate =
        calendarSystem === 'gregory' ? null : getCivilCalendarParts(date, timeZone, calendarSystem)
    const stepperYear = jumpYear ?? civilDate?.year ?? viewMonth.year
    const jumpYearRange =
        civilDate === null
            ? { max: 2200, min: 1900 }
            : {
                  max: getCivilCalendarParts(
                      monthJumpCursor(2200, 11, timeZone),
                      timeZone,
                      calendarSystem
                  ).year,
                  min: getCivilCalendarParts(
                      monthJumpCursor(1900, 0, timeZone),
                      timeZone,
                      calendarSystem
                  ).year,
              }
    const commitYear = (value: string) => {
        setYearDraft(value)
        const year = Number.parseInt(normalizeLocaleDigits(value), 10)
        if (Number.isFinite(year) && year >= jumpYearRange.min && year <= jumpYearRange.max) {
            setJumpYear(year)
        }
    }
    const monthNames = useMemo(
        () =>
            civilDate === null
                ? Array.from({ length: 12 }, (_, month) =>
                      format(monthJumpCursor(2024, month, settings.timeZone), 'LLLL', {
                          locale: settings.locale,
                      })
                  )
                : Array.from({ length: 12 }, (_, month) =>
                      formatCivilCalendarDate(
                          civilMonthCursor(
                              civilDate.year,
                              month + 1,
                              date,
                              timeZone,
                              calendarSystem
                          ),
                          timeZone,
                          locale,
                          calendarSystem,
                          { month: 'long' }
                      )
                  ),
        // civilDate is the anchor's civil year-month; recompute when it moves.
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [settings.locale, settings.timeZone, locale, timeZone, calendarSystem, civilDate?.year]
    )
    const jumpToMonth = (month: number) => {
        goTo(
            civilDate === null
                ? monthJumpCursor(stepperYear, month, settings.timeZone)
                : civilMonthCursor(stepperYear, month + 1, date, timeZone, calendarSystem)
        )
        setJumpOpen(false)
        setJumpYear(null)
        setYearDraft(null)
    }
    const isJumpMonth = (month: number, year: number | null) =>
        civilDate === null
            ? month === viewMonth.month - 1 && year === viewMonth.year
            : month + 1 === civilDate.month && year === civilDate.year

    useHotkeys(
        [
            {
                callback: () => today(),
                hotkey: 'T',
                options: { meta: { name: settings.i18n.labels.today } },
            },
            {
                callback: prev,
                hotkey: '[',
                options: { meta: { name: settings.i18n.labels.previous } },
            },
            {
                callback: next,
                hotkey: ']',
                options: { meta: { name: settings.i18n.labels.next } },
            },
            ...availableViews.map(availableView => ({
                callback: () => setView(availableView),
                hotkey: CALENDAR_VIEW_SHORTCUTS[availableView],
                options: { meta: { name: viewName(settings, availableView, dayCount) } },
            })),
        ],
        // No scoped target (PUB-21): the keys belong to the overview page, so they work
        // from the heading as well as from a focused day cell. Inputs stay ignored.
        {
            enabled: shortcutsEnabled,
            ignoreInputs: true,
            preventDefault: true,
            requireReset: true,
            stopPropagation: true,
        }
    )

    return (
        // C3: the toolbar keeps its place under the application header while the page scrolls.
        <div className="sticky top-14 z-20 -mx-1 mb-4 flex flex-wrap items-center justify-between gap-x-4 gap-y-3 bg-surface-background px-1 py-2 pointer-coarse:gap-y-4">
            {/* One date control: the arrows belong to Today, not beside it (pattern 8).
                On coarse pointers the buttons expand only their hit area (Batch B);
                overflow must not clip it, and inline expansion is off so flush
                neighbor targets never overlap. */}
            <div
                className="flex shrink-0 items-center divide-x divide-border overflow-hidden rounded-md border border-border bg-surface-raised [&>button]:rounded-none pointer-coarse:overflow-visible [&>button]:pointer-coarse:after:inset-x-0"
                role="group">
                <IconButton
                    label={settings.i18n.labels.previous}
                    shortcut="["
                    aria-keyshortcuts="["
                    onClick={prev}
                    size="icon-sm"
                    variant="ghost">
                    <AltArrowLeftIcon aria-hidden="true" className="rtl:-scale-x-100" />
                </IconButton>
                <Button
                    aria-keyshortcuts="T"
                    aria-pressed={isToday}
                    onClick={today}
                    size="sm"
                    variant="ghost">
                    {settings.i18n.labels.today}
                </Button>
                <IconButton
                    label={settings.i18n.labels.next}
                    shortcut="]"
                    aria-keyshortcuts="]"
                    onClick={next}
                    size="icon-sm"
                    variant="ghost">
                    <AltArrowRightIcon aria-hidden="true" className="rtl:-scale-x-100" />
                </IconButton>
            </div>
            <Popover
                open={jumpOpen}
                onOpenChange={open => {
                    setJumpOpen(open)
                    // Closing forgets the stepper, so the next opening starts on the month
                    // in view rather than on the last year visited.
                    if (!open) {
                        setJumpYear(null)
                        setYearDraft(null)
                    }
                }}>
                <PopoverTrigger
                    render={
                        <Button
                            className="order-first h-auto min-w-0 flex-1 justify-start px-0 text-start font-heading text-lg font-[580] leading-tight whitespace-normal [overflow-wrap:normal] hover:bg-transparent page-sm:order-none page-sm:min-w-max page-sm:text-2xl"
                            id="calendar-title"
                            size="sm"
                            variant="ghost">
                            {/* The month is the button's visible text and its accessible
                                name; the hint names what pressing it opens, so the name
                                never hides the text a reader can see. */}
                            <h2 className="min-w-0 text-start">{title}</h2>{' '}
                            <span className="sr-only">{settings.i18n.labels.goToDate}</span>
                        </Button>
                    }
                />
                <PopoverContent align="start" className="w-72 p-3">
                    <div className="flex items-center justify-between">
                        <IconButton
                            label={settings.i18n.labels.jumpPreviousYear}
                            onClick={() => setJumpYear(stepperYear - 1)}
                            size="icon-sm"
                            variant="ghost">
                            <AltArrowLeftIcon aria-hidden="true" className="rtl:-scale-x-100" />
                        </IconButton>
                        <input
                            aria-label={settings.i18n.labels.goToDate}
                            className="w-16 rounded-md bg-transparent py-0.5 text-center text-sm font-medium tabular-nums outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
                            inputMode="numeric"
                            onBlur={() => setYearDraft(null)}
                            // A year field opens with its value selected, so a far year is
                            // typed over it rather than after it.
                            onFocus={event => event.currentTarget.select()}
                            onChange={event => commitYear(event.target.value)}
                            value={yearDraft ?? formatYear(stepperYear, locale)}
                        />
                        <IconButton
                            label={settings.i18n.labels.jumpNextYear}
                            onClick={() => setJumpYear(stepperYear + 1)}
                            size="icon-sm"
                            variant="ghost">
                            <AltArrowRightIcon aria-hidden="true" className="rtl:-scale-x-100" />
                        </IconButton>
                    </div>
                    <div className="mt-2 grid grid-cols-3 gap-1">
                        {monthNames.map((month, index) => (
                            <Button
                                aria-pressed={isJumpMonth(index, jumpYear)}
                                key={month}
                                onClick={() => jumpToMonth(index)}
                                size="sm"
                                variant={isJumpMonth(index, stepperYear) ? 'secondary' : 'ghost'}>
                                {month}
                            </Button>
                        ))}
                    </div>
                </PopoverContent>
            </Popover>
            <div className="flex w-full max-w-full flex-wrap items-center justify-between gap-2 page-sm:ms-auto page-sm:w-auto page-sm:justify-end page-sm:gap-3 pointer-coarse:gap-y-5">
                {filterControl}
                {selectionAvailable ? (
                    <Button
                        aria-pressed={selectionMode}
                        onClick={() => onSelectionModeChange(!selectionMode)}
                        className="aria-pressed:bg-surface-hover aria-pressed:text-foreground"
                        size="sm"
                        variant="ghost">
                        <CheckIcon aria-hidden="true" />
                        <span className="max-page-sm:sr-only">{selectLabel}</span>
                    </Button>
                ) : null}
                <div
                    aria-label={settings.i18n.labels.selectView}
                    className="order-first me-auto flex items-center page-sm:order-none page-sm:me-0 rounded-md bg-muted p-0.5"
                    role="group">
                    {availableViews.map(availableView => (
                        <Button
                            aria-pressed={availableView === view}
                            aria-keyshortcuts={CALENDAR_VIEW_SHORTCUTS[availableView]}
                            className={
                                availableView === view
                                    ? 'bg-surface-raised font-[700] text-foreground shadow-none hover:bg-surface-raised'
                                    : 'text-muted-foreground'
                            }
                            key={availableView}
                            onClick={() => setView(availableView)}
                            size="sm"
                            variant="ghost">
                            {viewName(settings, availableView, dayCount)}
                            <Kbd aria-hidden="true" className="hidden page-sm:inline-flex">
                                {CALENDAR_VIEW_SHORTCUTS[availableView]}
                            </Kbd>
                        </Button>
                    ))}
                </div>
            </div>
        </div>
    )
}

interface EntryActions {
    readonly duePublicationIds: ReadonlySet<string>
    readonly onConfirmPlanned: (publication: PublicationSummary) => void
    readonly onMarkPublished: (publicationId: string) => void
    readonly onMoveTo: (publications: readonly PublicationSummary[]) => void
    readonly onOpen: (publicationId: string) => void
    readonly onPreview: (publicationId: string) => void
    readonly onRetry: (publicationId: string) => void
    readonly onSelect: (publicationIds: readonly string[]) => void
    readonly pending: boolean
    readonly readOnly: boolean
}

/**
 * What a drop would do, read live from the drag state while the pointer is
 * still down: the new local time, any channel limit the move would break,
 * and a queue slot landed on. The grid's own ghost shows where; this panel
 * says what it means. Warnings never block the drop.
 */
function PublicationDragPreview({
    channelsById,
    locale,
    publications,
    rulesByChannel,
    timeZone,
}: {
    readonly channelsById: ReadonlyMap<string, ChannelIdentity>
    readonly locale: string
    readonly publications: readonly PublicationSummary[]
    readonly rulesByChannel: ReadonlyMap<string, CalendarCadenceRules>
    readonly timeZone: string
}) {
    const drag = useEventCalendarSelector<
        PublicationCalendarEventData,
        EventCalendarDragState<PublicationCalendarEventData> | null
    >(state => state.drag)
    const { view } = useEventCalendarView()
    if (drag === null || drag.kind !== 'move') return null
    const members = entryPublications(drag.occurrence.event.data)
    const lead = members[0]
    if (lead?.scheduledAt == null) return null
    const shiftMs = drag.proposedStart.getTime() - drag.occurrence.start.getTime()
    const newAt = lead.scheduledAt + shiftMs
    const warnings = calendarMoveCadenceWarnings({
        members,
        publications,
        rulesByChannel,
        shiftMs,
    })
    const slotChannels =
        view === 'week' || view === 'day'
            ? calendarMoveSlotChannels({ members, rulesByChannel, shiftMs })
            : []
    const anyPlanned = members.some(publication => publication.state === 'planned')
    const recurring = entryIsRecurring(members)
    return (
        <div
            className="pointer-events-none fixed inset-x-0 bottom-5 z-50 flex justify-center px-4"
            data-calendar-drag-preview="true">
            <div className="grid max-w-full gap-1 rounded-lg border border-border bg-popover px-3 py-2 text-sm shadow-overlay">
                <p className="font-medium">
                    {m.calendar_drag_preview_time({
                        time: formatProjectDateTime(newAt, timeZone, locale),
                    })}
                </p>
                {warnings.map(warning => (
                    <p
                        className="flex items-center gap-1.5 text-state-attention"
                        key={`${warning.channelId}:${warning.rule}`}
                        data-calendar-drag-cadence-warning={warning.rule}>
                        <DangerTriangleIcon aria-hidden="true" className="size-3.5 shrink-0" />
                        {warning.rule === 'daily_max'
                            ? m.calendar_drag_cadence_daily_message({
                                  channel:
                                      channelsById.get(warning.channelId)?.name ??
                                      warning.channelId,
                                  count: formatNumber(warning.count, locale),
                                  maximum: formatNumber(warning.maximum, locale),
                              })
                            : m.calendar_drag_cadence_weekly_message({
                                  channel:
                                      channelsById.get(warning.channelId)?.name ??
                                      warning.channelId,
                                  count: formatNumber(warning.count, locale),
                                  maximum: formatNumber(warning.maximum, locale),
                              })}
                    </p>
                ))}
                {slotChannels.map(channelId => (
                    <p
                        className="text-muted-foreground"
                        key={channelId}
                        data-calendar-drag-slot-hint="true">
                        {m.calendar_drag_slot_hint({
                            channel: channelsById.get(channelId)?.name ?? channelId,
                            time: formatProjectDateTime(newAt, timeZone, locale),
                        })}
                    </p>
                ))}
                {anyPlanned ? (
                    <p className="text-muted-foreground">{m.calendar_drag_planned_hint()}</p>
                ) : null}
                {recurring === null ? null : (
                    <p className="text-muted-foreground">{m.calendar_drag_recurring_hint()}</p>
                )}
            </div>
        </div>
    )
}

function CalendarBody({
    actions,
    channelsById,
    hideEmptyState,
    locale,
    onEventClick,
    onToggleSelection,
    projectId,
    selectedPublicationIds,
    selectionMode,
    timeZone,
}: {
    readonly actions: EntryActions
    readonly channelsById: ReadonlyMap<string, ChannelIdentity>
    readonly hideEmptyState: boolean
    readonly locale: string
    readonly onEventClick: (publicationId: string) => void
    readonly onToggleSelection: (publicationIds: readonly string[]) => void
    readonly projectId: string
    readonly selectedPublicationIds: ReadonlySet<string>
    readonly selectionMode: boolean
    readonly timeZone: string
}) {
    const { view } = useEventCalendarView()

    if (view === 'agenda') {
        return (
            <div data-calendar-view="agenda">
                <PublicationCalendarAgenda
                    actions={actions}
                    channelsById={channelsById}
                    hideEmptyState={hideEmptyState}
                    locale={locale}
                    onEventClick={onEventClick}
                    onToggleSelection={onToggleSelection}
                    selectedPublicationIds={selectedPublicationIds}
                    selectionMode={selectionMode}
                    timeZone={timeZone}
                />
            </div>
        )
    }

    if (view === 'week' || view === 'day') {
        return (
            <div data-calendar-view={view}>
                <EventCalendarTimeGrid storageKey={projectId} />
            </div>
        )
    }

    // The month fits the width it is given, phones included: a 60rem floor left most
    // columns off-screen with no pan affordance (PUB-01). The agenda stays the phone
    // default; an explicit month is narrow but whole. Its cell height decides how many
    // entries fit, and the rest wait in the day's popover, so the week rows never grow.
    return (
        <div className="flex min-h-0 flex-1 flex-col" data-calendar-view="month">
            <EventCalendarMonthView maxEventsPerCell="auto" />
        </div>
    )
}

/**
 * The height a surface gets when it has to fill the window: from its own top edge to the
 * bottom of the viewport, less the page's own bottom gap. The top is read in document
 * coordinates, so scrolling never feeds back into the measurement, and the strip above the
 * calendar is measured rather than assumed.
 */
function useViewportHeight(
    shell: RefObject<HTMLDivElement | null>,
    active: boolean,
    minHeightRem: number
) {
    const [height, setHeight] = useState<number | null>(null)
    useLayoutEffect(() => {
        if (!active) {
            setHeight(null)
            return
        }
        const element = shell.current
        if (element === null) return
        const measure = () => {
            const box = element.getBoundingClientRect()
            // Assistant mode hides the page: a display-less box has no height to derive, and
            // folding the window scroll into the grid would move it under the reader when the
            // page comes back. Keep the height it had and measure again on return.
            if (box.width === 0) return
            const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16
            const top = documentTop(element)
            const available = window.innerHeight - top - pageBottomPadding(element, rem)
            const next = Math.max(minHeightRem * rem, Math.round(available))
            setHeight(current => (current === next ? current : next))
        }
        measure()
        const observer = new ResizeObserver(measure)
        // The summary strip and the filter conditions above the calendar appear, wrap and
        // disappear with the data, which moves the calendar's top edge.
        const above = element.parentElement
        if (above !== null) observer.observe(above)
        window.addEventListener('resize', measure)
        return () => {
            observer.disconnect()
            window.removeEventListener('resize', measure)
        }
    }, [active, minHeightRem, shell])
    return height
}

/**
 * The gap the page already leaves under its content, so a grid that fills the window ends
 * where the page ends instead of adding a scrollbar for a few stray pixels.
 */
function pageBottomPadding(element: HTMLElement, rem: number) {
    const page = element.closest('main')
    const padding = page === null ? Number.NaN : parseFloat(getComputedStyle(page).paddingBottom)
    return Number.isFinite(padding) ? padding : MONTH_BOTTOM_GAP_REM * rem
}

/**
 * An element's distance from the top of the document, whichever container scrolls it: the
 * window in Studio, or the page pane when the Assistant shares the frame.
 */
function documentTop(element: HTMLElement) {
    let top = element.getBoundingClientRect().top
    for (let parent = element.parentElement; parent !== null; parent = parent.parentElement) {
        top += parent.scrollTop
    }
    return top + window.scrollY
}

/**
 * The automatic view follows the width the calendar is given, not the viewport: beside the
 * Assistant a calendar narrower than 48 rem shows the agenda, as it does on a phone.
 */
function useNarrowCalendar(shell: RefObject<HTMLDivElement | null>) {
    const [narrow, setNarrow] = useState(() =>
        typeof window === 'undefined' ? false : window.matchMedia(MOBILE_CALENDAR_QUERY).matches
    )
    useLayoutEffect(() => {
        const element = shell.current
        if (!element) return
        const measure = () => {
            const { width } = element.getBoundingClientRect()
            // A hidden page (Assistant mode) has no width: keep its view so the page keeps its
            // height and scroll position for the return.
            if (width === 0) return
            const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16
            setNarrow(width < 48 * rem)
        }
        const observer = new ResizeObserver(measure)
        observer.observe(element)
        measure()
        return () => observer.disconnect()
    }, [shell])
    return narrow
}

function PublicationCalendarAgenda({
    actions,
    channelsById,
    hideEmptyState,
    locale,
    onEventClick,
    onToggleSelection,
    selectedPublicationIds,
    selectionMode,
    timeZone,
}: {
    readonly actions: EntryActions
    readonly channelsById: ReadonlyMap<string, ChannelIdentity>
    readonly hideEmptyState: boolean
    readonly locale: string
    readonly onEventClick: (publicationId: string) => void
    readonly onToggleSelection: (publicationIds: readonly string[]) => void
    readonly selectedPublicationIds: ReadonlySet<string>
    readonly selectionMode: boolean
    readonly timeZone: string
}) {
    const occurrences = useEventCalendarOccurrences<PublicationCalendarEventData>()
    const settings = useEventCalendarSettings<PublicationCalendarEventData>()
    const groups = useMemo(() => {
        const byDate = new Map<
            string,
            {
                readonly date: Date
                readonly occurrences: EventCalendarOccurrence<PublicationCalendarEventData>[]
            }
        >()

        for (const occurrence of occurrences) {
            const key = toDateKey(occurrence.start, timeZone)
            const current = byDate.get(key)
            if (current === undefined) {
                byDate.set(key, { date: occurrence.start, occurrences: [occurrence] })
            } else {
                current.occurrences.push(occurrence)
            }
        }

        return [...byDate.values()]
    }, [occurrences, timeZone])

    if (groups.length === 0) {
        // The page's own guidance row already says the project has no publications.
        if (hideEmptyState) return null
        return (
            <EmptyState
                className="py-16"
                data-calendar-agenda-empty="true"
                illustration="event"
                title={settings.i18n.labels.noEvents}
            />
        )
    }

    const dateFormatter = createDateTimeFormatter(locale, {
        day: 'numeric',
        month: 'long',
        timeZone,
        weekday: 'long',
    })

    return (
        <div className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-surface-raised">
            {groups.map(group => (
                <section className="p-2" key={toDateKey(group.date, timeZone)}>
                    {/* A day heading capitalizes its first letter only: the locale owns the
                        rest of the casing, so a month name keeps its own lower case. */}
                    <h3 className="px-2 pt-1 pb-1.5 text-xs font-medium text-muted-foreground first-letter:uppercase">
                        {dateFormatter.format(group.date)}
                    </h3>
                    <div className="grid gap-1">
                        {group.occurrences.map(occurrence => {
                            const publication = occurrence.event.data?.publication
                            if (publication === undefined) {
                                const taken = occurrence.event.data?.occupancy
                                if (taken === undefined) return null
                                return (
                                    <div
                                        className="flex min-w-0 items-center gap-3 rounded-md px-2 py-2 text-muted-foreground italic"
                                        data-occupancy="true"
                                        key={occurrence.key}>
                                        <span
                                            aria-hidden="true"
                                            className="h-5 w-px shrink-0 bg-current"
                                        />
                                        <span className="min-w-0 truncate text-sm" dir="auto">
                                            {occurrence.event.title}
                                        </span>
                                        <span className="ms-auto shrink-0 text-xs">
                                            {formatProjectTime(taken.at, timeZone, locale, {
                                                viewerTimeZone: timeZone,
                                            })}
                                        </span>
                                    </div>
                                )
                            }
                            const time = formatProjectTime(
                                publication.scheduledAt as number,
                                timeZone,
                                locale,
                                { viewerTimeZone: timeZone }
                            )
                            const members = occurrence.event.data?.publications ?? [publication]
                            const memberIds = members.map(item => item.id)
                            const channelLabel = members.map(item => item.channelName).join(', ')
                            const selected = memberIds.every(id => selectedPublicationIds.has(id))
                            return (
                                <button
                                    aria-pressed={selectionMode ? selected : undefined}
                                    className={cn(
                                        'group flex min-w-0 items-center gap-3 rounded-md px-2 py-2 text-start transition-colors hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ring',
                                        selected &&
                                            'bg-primary/15 hover:bg-primary/20 dark:bg-primary/20 dark:hover:bg-primary/25',
                                        // RC-080: a planned entry keeps the same quiet dashed
                                        // outline in the agenda list as its chip does in the
                                        // grid, so the unconfirmed state is visible in both.
                                        calendarEntryPlanned(members) &&
                                            'outline-1 -outline-offset-1 outline-dashed outline-muted-foreground/50'
                                    )}
                                    data-selected={selected || undefined}
                                    data-calendar-entry-planned={
                                        calendarEntryPlanned(members) || undefined
                                    }
                                    key={occurrence.key}
                                    onClick={() =>
                                        selectionMode
                                            ? onToggleSelection(memberIds)
                                            : onEventClick(publication.id)
                                    }
                                    type="button">
                                    <PublicationEntryMenu {...actions} publications={members}>
                                        <span className="flex w-4 shrink-0 justify-center">
                                            <CalendarStatusGlyph
                                                publications={members}
                                                status={calendarEntryStatus(
                                                    members,
                                                    actions.duePublicationIds
                                                )}
                                            />
                                        </span>
                                        <span className="w-16 shrink-0 text-xs tabular-nums text-muted-foreground">
                                            {time}
                                        </span>
                                        <ChannelMarks
                                            channelsById={channelsById}
                                            publications={members}
                                            size="sm"
                                        />
                                        <span
                                            className="min-w-0 flex-1 truncate text-sm font-medium"
                                            dir="auto">
                                            {occurrence.event.title}
                                        </span>
                                        <span className="sr-only page-sm:hidden">
                                            {channelLabel}
                                        </span>
                                        <span
                                            className="hidden min-w-0 max-w-[35%] truncate text-xs text-muted-foreground page-sm:inline"
                                            data-agenda-channel="true"
                                            dir="auto">
                                            {channelLabel}
                                        </span>
                                    </PublicationEntryMenu>
                                </button>
                            )
                        })}
                    </div>
                </section>
            ))}
        </div>
    )
}

function PublicationEventContent({
    actions,
    channelsById,
    occurrence,
    locale,
    timeZone,
    view,
}: {
    readonly actions: EntryActions
    readonly channelsById: ReadonlyMap<string, ChannelIdentity>
    readonly occurrence: EventCalendarOccurrence<PublicationCalendarEventData>
    readonly locale: string
    readonly timeZone: string
    readonly view?: CalendarView
}) {
    const publication = occurrence.event.data?.publication
    if (publication === undefined) {
        if (occurrence.event.data?.occupancy === undefined) return null
        // Time taken by another project: muted, never interactive, only what the caller may know.
        return (
            <span
                className="flex min-w-0 items-center gap-1.5 text-muted-foreground italic"
                data-occupancy="true">
                <span aria-hidden="true" className="h-3 w-px shrink-0 self-center bg-current" />
                <span className="min-w-0 truncate" dir="auto">
                    {occurrence.event.title}
                </span>
                <span className="hidden shrink-0 @[12rem]:inline">
                    {formatProjectTime(occurrence.event.data.occupancy.at, timeZone, locale, {
                        viewerTimeZone: timeZone,
                    })}
                </span>
            </span>
        )
    }
    const time = formatProjectTime(publication.scheduledAt as number, timeZone, locale, {
        viewerTimeZone: timeZone,
    })
    const members = occurrence.event.data?.publications ?? [publication]
    const channelNames = members.map(item => item.channelName).join(', ')
    const month = view === 'month'

    // C1/C7: every entry carries its state, its channels and its time. The hover card details
    // each channel; a right click opens the entry's actions.
    return (
        <PublicationEntryMenu {...actions} publications={members}>
            <span
                // A month column holds a mark, up to three channel marks and a time in ~140 px,
                // which left two letters of title, so a month chip reads in two rows: what it is
                // and when, then the title across the whole column. Every other view has the room
                // for one row, and the week position already says the time.
                className={cn(
                    'flex min-w-0 flex-1',
                    month ? 'flex-col items-stretch gap-0.5' : 'items-center gap-1.5'
                )}
                data-calendar-entry-channels={members.length}
                // RC-080: the chip's dashed outline keys off this mark (the chip itself is
                // rendered by the calendar, which the entry content cannot class directly).
                data-calendar-entry-planned={calendarEntryPlanned(members) || undefined}>
                {/* The marks keep their size (flex-shrink 0): a shrinkable marks row
                    clips into the title and hides its first letters (P2). */}
                <span className={cn('flex shrink-0 items-center', month ? 'gap-1' : 'gap-1.5')}>
                    <CalendarStatusGlyph
                        publications={members}
                        status={calendarEntryStatus(members, actions.duePublicationIds)}
                    />
                    <ChannelMarks
                        channelsById={channelsById}
                        publications={members}
                        size={month ? '2xs' : 'xs'}
                    />
                    <span
                        className={cn(
                            'shrink-0 tabular-nums text-muted-foreground',
                            view === 'week' && 'sr-only',
                            // The month states the time beside the marks, at the smallest step
                            // that leaves the three marks their room (C1).
                            month && 'text-[0.6875rem] leading-none @max-[8rem]:sr-only'
                        )}>
                        {time}
                    </span>
                </span>
                <span
                    // A month title takes the row below its marks: the column's whole width, with
                    // a leading that keeps both rows inside the one lane the month measures.
                    // Elsewhere the title takes the space the marks leave and truncates at its
                    // end (inline-end under dir="auto"), never under the marks (P2).
                    // A phone's month column has room for two letters of it, which tell nothing:
                    // there the marks speak and a tap opens the post (PUB-01).
                    className={cn(
                        'min-w-0 truncate font-medium',
                        month ? 'leading-[1.1] @max-[4rem]:sr-only' : 'flex-1'
                    )}
                    data-calendar-entry-title="true"
                    dir="auto">
                    {occurrence.event.title}
                </span>
                <span className={cn('sr-only', view === 'day' && '@[24rem]:hidden')}>
                    {channelNames}
                </span>
                {view === 'day' ? (
                    <span
                        className="hidden min-w-0 truncate text-muted-foreground @[24rem]:inline"
                        dir="auto">
                        {channelNames}
                    </span>
                ) : null}
            </span>
        </PublicationEntryMenu>
    )
}

const MAX_CHANNEL_MARKS = 3

/** The channels of one calendar entry: brand marks overlapping, then a count. */
function ChannelMarks({
    channelsById,
    className,
    publications,
    size,
}: {
    readonly channelsById: ReadonlyMap<string, ChannelIdentity>
    readonly className?: string
    readonly publications: readonly PublicationSummary[]
    readonly size: '2xs' | 'xs' | 'sm'
}) {
    const shown = publications.slice(0, MAX_CHANNEL_MARKS)
    const hidden = publications.length - shown.length
    return (
        <span className={cn('flex shrink-0 items-center', className)} data-channel-marks="true">
            {shown.map((publication, index) => (
                <ChannelAvatar
                    channel={
                        channelsById.get(publication.channelId) ?? {
                            id: publication.channelId,
                            name: publication.channelName,
                            profileId: '',
                        }
                    }
                    className={cn('ring-1 ring-background', index > 0 && '-ms-1')}
                    key={publication.id}
                    size={size}
                />
            ))}
            {hidden > 0 ? (
                <span className="ms-0.5 @max-[4rem]:sr-only text-[0.625rem] tabular-nums text-muted-foreground">
                    +{formatMessageNumber(hidden)}
                </span>
            ) : null}
        </span>
    )
}

function calendarTimeFor(date: Date, timeZone: string) {
    const parts = getZonedDateTimeParts(date.getTime(), timeZone)
    return `${String(parts.hour).padStart(2, '0')}:${String(parts.minute).padStart(2, '0')}`
}

function calendarEventKey(event: { readonly id: string; readonly start: Date }) {
    return `${event.id}::${event.start.toISOString()}`
}

function viewName(
    settings: ReturnType<typeof useEventCalendarSettings>,
    view: CalendarView,
    dayCount: number
) {
    if (view === 'days') return settings.i18n.viewNames.days(dayCount)
    return settings.i18n.viewNames[view]
}

type DateFnsLocaleKey =
    | 'ar'
    | 'de'
    | 'en'
    | 'es'
    | 'fa'
    | 'fr'
    | 'hi'
    | 'id'
    | 'it'
    | 'ja'
    | 'ko'
    | 'nl'
    | 'pl'
    | 'pt'
    | 'pt-pt'
    | 'ru'
    | 'th'
    | 'tr'
    | 'ur'
    | 'vi'
    | 'zh'

function calendarLocale(locale: string): DateFnsLocaleKey {
    return locale === 'fr' ||
        locale === 'es' ||
        locale === 'de' ||
        locale === 'it' ||
        locale === 'pt' ||
        locale === 'nl' ||
        locale === 'pl' ||
        locale === 'ja' ||
        locale === 'zh' ||
        locale === 'ko' ||
        locale === 'id' ||
        locale === 'ru' ||
        locale === 'tr' ||
        locale === 'vi' ||
        locale === 'th' ||
        locale === 'hi' ||
        locale === 'pt-pt' ||
        locale === 'ar' ||
        locale === 'fa' ||
        locale === 'ur'
        ? locale
        : 'en'
}

/** The words and date shapes the project calendar draws with. Exported for its tests. */
export function createCalendarI18n(locale: string, timeZone: string) {
    const messageLocale = calendarLocale(locale)
    const messageOptions = { locale: messageLocale } as const
    const calendarClockFormat = usesTwelveHourClock(locale) ? 'h:mm a' : 'HH:mm'
    return {
        labels: {
            addEvent: m.calendar_add_event({}, messageOptions),
            allDay: m.calendar_all_day({}, messageOptions),
            continues: m.calendar_continues({}, messageOptions),
            dropNotAllowed: m.calendar_drop_not_allowed({}, messageOptions),
            event: m.calendar_event({}, messageOptions),
            eventDetails: (title: string) => title,
            events: (count: number) => m.calendar_events({ count: count }, messageOptions),
            goToDate: m.calendar_go_to_date({}, messageOptions),
            jumpNextYear: m.calendar_jump_next_year_label({}, messageOptions),
            jumpPreviousYear: m.calendar_jump_previous_year_label({}, messageOptions),
            loading: m.calendar_loading({}, messageOptions),
            more: (count: number) => m.calendar_more({ count: count }, messageOptions),
            moreCompact: (count: number) => `+${formatNumber(count, locale)}`,
            next: m.calendar_next({}, messageOptions),
            noEvents: m.calendar_no_events({}, messageOptions),
            previous: m.calendar_previous({}, messageOptions),
            resizeColumn: (day: string) => m.calendar_resize_column({ day }, messageOptions),
            resources: m.calendar_resources({}, messageOptions),
            selectView: m.calendar_select_view({}, messageOptions),
            stripEarlier: m.calendar_strip_earlier({}, messageOptions),
            stripLater: m.calendar_strip_later({}, messageOptions),
            timeFrom: (time: string) => m.calendar_time_from({ time }, messageOptions),
            timeRange: (from: string, to: string) => `${from} - ${to}`,
            timeUntil: (time: string) => m.calendar_time_until({ time }, messageOptions),
            today: m.calendar_today({}, messageOptions),
            toggleDayEvents: (count: number) => formatNumber(count, locale),
            viewShortcuts: {
                ...CALENDAR_VIEW_SHORTCUTS,
            },
            week: (weekNumber: number) =>
                m.calendar_week_short(
                    { weekNumber: formatNumber(weekNumber, locale) },
                    messageOptions
                ),
        },
        viewNames: {
            agenda: m.calendar_view_agenda({}, messageOptions),
            day: m.calendar_view_day({}, messageOptions),
            days: (count: number) => m.calendar_view_days({ count: count }, messageOptions),
            month: m.calendar_view_month({}, messageOptions),
            resource: m.calendar_view_resource({}, messageOptions),
            week: m.calendar_view_week({}, messageOptions),
        },
        formats: {
            // The gutter follows the locale's own clock, like every displayed time
            // (ADR-103 §7): a 12-hour locale reads "1:41 PM", a 24-hour locale "13:41".
            ...(messageLocale === 'en'
                ? {}
                : {
                      dayTitle: 'EEEE d MMMM yyyy',
                      agendaDayHeader: 'EEEE d MMMM',
                      moreDayHeader: 'EEEE d MMMM',
                  }),
            eventTime: calendarClockFormat,
            timeGutter: calendarClockFormat,
            timeGutterMinute: calendarClockFormat,
            // One weekday name per locale, in this grid's header and in the picker's
            // weekday row (QA1A-16), and at every column width: the narrow form wraps
            // Persian weekdays into `۱ش`, which reads as a day number (QA2B-2).
            monthDayHeader: WEEKDAY_LABEL_FORMAT,
            monthDayHeaderNarrow: WEEKDAY_LABEL_FORMAT,
        },
        functions: {
            formatTitle: (
                view: string,
                { date, activeRange }: { date: Date; activeRange: { start: Date; end: Date } }
            ) => formatCalendarTitle(view, date, activeRange, locale, timeZone),
            formatDayRange: (range: { start: Date; end: Date }) =>
                formatCalendarTitle('week', range.start, range, locale, timeZone),
            formatEventTime: (start: Date) =>
                formatProjectTime(start.getTime(), timeZone, locale, { viewerTimeZone: timeZone }),
        },
    }
}
