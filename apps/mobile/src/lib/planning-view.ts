export type PlanningView = 'list' | 'week' | 'month'

export function planningView(requested: string | undefined, saved: string | null): PlanningView {
    if (requested === 'list') return 'list'
    if (requested === 'calendar') return 'week'
    return saved === 'month' || saved === 'list' ? saved : 'week'
}
