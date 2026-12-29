import { useLocalSearchParams } from 'expo-router'
import { useEffect, useState } from 'react'
import { View } from 'react-native'

import { Segmented } from '../components/ui'
import { planningView, type PlanningView } from '../lib/planning-view'
import type { QueueFilter } from '../lib/queue-feed'
import { useApp } from '../lib/state'
import { CalendarScreen } from './CalendarScreen'
import { QueueScreen } from './QueueScreen'

const filters: readonly QueueFilter[] = ['all', 'scheduled', 'planned', 'drafts', 'attention']

/** The week, the month and the list are three readings of one plan. */
export function PlanningScreen() {
    const { say, t, theme, pendingPublication, preferredPlan, rememberPlan } = useApp()
    const params = useLocalSearchParams<{ view?: string; day?: string; filter?: string }>()
    const [view, setView] = useState(() => planningView(params.view, preferredPlan))
    const filter = filters.find(value => value === params.filter)

    // A link names what it wants to see; tapping the tab again keeps the last view.
    useEffect(() => {
        if (params.view === 'list') setView('list')
        else if (params.view === 'calendar') setView('week')
    }, [params.view, params.day, params.filter])
    // The list opens a publication asked for from a notification or the search.
    useEffect(() => {
        if (pendingPublication !== null) setView('list')
    }, [pendingPublication])

    return (
        <View style={{ flex: 1, backgroundColor: theme.background }}>
            <View style={{ paddingHorizontal: 12, paddingTop: 12, paddingBottom: 8 }}>
                <Segmented<PlanningView>
                    label={say('planning_title')}
                    value={view}
                    options={[
                        { value: 'week', label: t('calendar_view_week') },
                        { value: 'month', label: t('calendar_view_month') },
                        { value: 'list', label: say('planning_list_label') },
                    ]}
                    onChange={next => {
                        setView(next)
                        rememberPlan(next)
                    }}
                />
            </View>
            {view === 'list' ? (
                <QueueScreen key={filter} filter={filter} />
            ) : (
                <CalendarScreen key={params.day} day={params.day} viewMode={view} />
            )}
        </View>
    )
}
