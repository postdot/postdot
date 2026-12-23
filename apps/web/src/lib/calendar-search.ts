import { isCalendarDateKey } from '@/lib/publication-calendar'
import {
    isPublicationCalendarView,
    type PublicationCalendarView,
} from '@/lib/publication-calendar-events'

export interface CalendarSearch {
    channelIds?: string
    states?: string
    assignee?: 'me'
    campaignId?: string
    date?: string
    view?: PublicationCalendarView
}

/** The part of an address the calendar understands: day, view and filters. */
export function calendarSearch(search: Record<string, unknown>): CalendarSearch {
    const validated: CalendarSearch = {}
    if (typeof search.channelIds === 'string') validated.channelIds = search.channelIds
    if (typeof search.states === 'string') validated.states = search.states
    if (search.assignee === 'me') validated.assignee = 'me'
    if (typeof search.campaignId === 'string') validated.campaignId = search.campaignId
    if (isCalendarDateKey(search.date)) {
        validated.date = search.date
    }
    if (isPublicationCalendarView(search.view)) {
        validated.view = search.view
    }
    return validated
}
