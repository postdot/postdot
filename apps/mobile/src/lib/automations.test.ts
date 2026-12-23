import { expect, it } from 'bun:test'

import { parseApiError } from './api'
import { newPlan, planProblem, runRefusal, settledPlan } from './automations'

const written = { ...newPlan('UTC'), name: ' Morning ', instructions: 'Read the comments' }

it('grants a new automation nothing, and asks for what is missing', () => {
    expect(newPlan('UTC').allowedActions).toEqual([])
    expect(planProblem(newPlan('UTC'))).toBe('common_name_required')
    expect(planProblem({ ...written, triggerKind: 'schedule' })).toBe(
        'automations_days_required_message'
    )
    expect(planProblem({ ...written, triggerKind: 'event' })).toBe(
        'automations_event_required_message'
    )
    expect(planProblem({ ...written, maxActionsPerRun: 0 })).toBe(
        'automations_max_actions_invalid_message'
    )
    expect(planProblem(written)).toBeNull()
})

it('sends only the trigger that was chosen', () => {
    const plan = { ...written, eventKind: 'feed_item' as const }
    expect(settledPlan(plan)).toMatchObject({ name: 'Morning', schedule: null, eventKind: null })
    expect(settledPlan({ ...plan, triggerKind: 'event' }).eventKind).toBe('feed_item')
})

it('says why a run did not start', () => {
    const refused = (status: number, code: string) =>
        runRefusal(parseApiError(status, { error: { code, message: '' } }))
    expect(refused(429, 'budget_exceeded')).toBe('automations_run_budget_message')
    expect(refused(409, 'automation_paused')).toBe('automations_run_paused_message')
    expect(refused(429, 'automations_disabled')).toBe('automations_run_refused_message')
    expect(refused(500, 'request_failed')).toBeNull()
})
