import { describe, expect, test } from 'bun:test'

import { Dialog } from '@postdot/ui/components/dialog'
import { renderToStaticMarkup } from 'react-dom/server'

import { ApiError } from '@/lib/api'
import type { ProjectAutomation, ProjectAutomationRun } from '@/lib/automations-api'

import {
    AutomationFormContent,
    AutomationRowItem,
    AutomationRunsContent,
    automationRunErrorMessage,
    validateAutomationForm,
    ProjectAutomationsView,
    type AutomationFormFields,
    type ProjectAutomationsData,
} from './project-automations-page'

const automation: ProjectAutomation = {
    id: 'automation-1',
    projectId: 'project-1',
    ownerUserId: 'user-1',
    name: 'Morning comment check',
    instructions: 'Check new comments and draft replies.',
    triggerKind: 'schedule',
    eventKind: null,
    schedule: { daysOfWeek: [3, 1], hour: 9, minute: 30, timeZone: 'Europe/Paris' },
    allowedActions: ['draft', 'reply_comments'],
    channelIds: null,
    maxActionsPerRun: 5,
    perRunTokenCap: null,
    model: null,
    status: 'active',
    pausedReason: null,
    consecutiveFailures: 0,
    nextRunAt: 1_800_000_000_000,
    lastRunAt: 1_799_913_600_000,
    createdAt: 1_799_000_000_000,
    updatedAt: 1_799_000_000_000,
}

const completedRun: ProjectAutomationRun = {
    id: 'run-1',
    automationId: 'automation-1',
    projectId: 'project-1',
    triggeredBy: 'schedule',
    triggeredByUserId: null,
    scheduledFor: 1_799_913_600_000,
    eventKind: null,
    eventKey: null,
    status: 'completed',
    summary: 'Replied to three comments as drafts.',
    actionsTaken: ['Created a draft reply', 'Scheduled a post'],
    inputTokens: 800,
    outputTokens: 434,
    totalTokens: 1234,
    errorMessage: null,
    startedAt: 1_799_913_600_000,
    finishedAt: 1_799_913_660_000,
}

const noop = async () => {}
const viewProps = {
    locale: 'en',
    timeZone: 'Europe/Paris',
    onRefusal: () => {},
    onCreate: noop,
    onUpdate: noop,
    onDelete: noop,
    onRunNow: async () => completedRun,
    onListRuns: async () => [completedRun],
}

function renderView(data: ProjectAutomationsData) {
    return renderToStaticMarkup(<ProjectAutomationsView data={data} {...viewProps} />)
}

function renderRow(overrides: Partial<ProjectAutomation>, busy = false, canManage = true) {
    return renderToStaticMarkup(
        <AutomationRowItem
            automation={{ ...automation, ...overrides }}
            busy={busy}
            canManage={canManage}
            channels={[{ id: 'channel-1', name: 'Studio blog' }]}
            locale="en"
            timeZone="Europe/Paris"
            onDelete={() => {}}
            onEdit={() => {}}
            onPauseToggle={() => {}}
            onRunNow={() => {}}
            onViewRuns={() => {}}
        />
    )
}

/** The opening tag of the button carrying `label`, so its attributes are testable. */
function buttonOpeningTag(html: string, label: string): string {
    const labelIndex = html.indexOf(label)
    const start = html.lastIndexOf('<button', labelIndex)
    const end = html.indexOf('>', start)
    return html.slice(start, end + 1)
}

describe('ProjectAutomationsView permissions', () => {
    test('a viewer reads the list and the run history button, with no editor controls', () => {
        const html = renderView({ automations: [automation], canManage: false, channels: [] })

        expect(html).toContain('Morning comment check')
        expect(html).toContain('>Run history<')
        expect(html).toContain('Only project editors can change automations.')
        expect(html).not.toContain('>Run now<')
        expect(html).not.toContain('>Pause<')
        expect(html).not.toContain('>Resume<')
        expect(html).not.toContain('>Edit<')
        expect(html).not.toContain('>Delete<')
        expect(html).not.toContain('>New automation<')
    })

    test('an editor sees create, run, pause, edit and delete controls', () => {
        const html = renderView({ automations: [automation], canManage: true, channels: [] })

        expect(html).toContain('>New automation<')
        expect(html).toContain('>Run now<')
        expect(html).toContain('>Pause<')
        expect(html).toContain('>Edit<')
        expect(html).toContain('>Delete<')
        expect(html).not.toContain('Only project editors can change automations.')
    })
})

describe('ProjectAutomationsView list', () => {
    test('the list shows trigger, grant, channels and next and last run', () => {
        const html = renderView({ automations: [automation], canManage: true, channels: [] })

        expect(html).toContain('Monday')
        expect(html).toContain('Wednesday')
        expect(html).toContain('9:30 AM')
        expect(html).toContain('Europe/Paris')
        expect(html).toContain('Active')
        expect(html).toContain('Create drafts')
        expect(html).toContain('Reply to comments')
        expect(html).toContain('All project channels')
        expect(html).toContain('Next run:')
        expect(html).toContain('Last run:')
    })

    test('an empty project says so and still offers creation to an editor', () => {
        const html = renderView({ automations: [], canManage: true, channels: [] })

        expect(html).toContain('No automations yet.')
        expect(html).toContain('>New automation<')
    })

    test('a manual automation reads as manual only', () => {
        const html = renderView({
            automations: [
                { ...automation, triggerKind: 'manual', schedule: null, nextRunAt: null },
            ],
            canManage: false,
            channels: [],
        })

        expect(html).toContain('Manual only')
        expect(html).not.toContain('Next run:')
    })

    test('an event automation reads as its event, with no next run', () => {
        const html = renderRow({
            triggerKind: 'event',
            eventKind: 'publication_failed',
            schedule: null,
            nextRunAt: null,
        })

        expect(html).toContain('Publication fails')
        expect(html).not.toContain('Next run:')
    })

    test('a paused automation names its reason and disables run now', () => {
        const html = renderRow({
            status: 'paused',
            pausedReason: 'Paused after repeated failures.',
        })

        expect(html).toContain('Paused')
        expect(html).toContain('Paused after repeated failures.')
        expect(html).toContain('>Resume<')
        expect(buttonOpeningTag(html, 'Run now')).toContain('disabled')
    })

    test('a running run now keeps its label and reports busy', () => {
        const html = renderRow({}, true)

        expect(html).toContain('aria-busy="true"')
        expect(html).toContain('>Run now<')
    })
})

describe('AutomationFormContent permissions', () => {
    test('publishing stays off by default for a new automation, with no caution shown', () => {
        const html = renderToStaticMarkup(
            <Dialog open={true}>
                <AutomationFormContent
                    channels={[{ id: 'channel-1', name: 'Studio blog' }]}
                    initial={null}
                    locale="en"
                    pending={false}
                    timeZone="Europe/Paris"
                    onCancel={() => {}}
                    onSubmit={() => {}}
                />
            </Dialog>
        )

        expect(html).toContain('Publish automatically without approval')
        const publishIndex = html.indexOf('automation-action-publish')
        expect(html.slice(publishIndex, publishIndex + 400)).toContain('aria-checked="false"')
        expect(html).not.toContain('Posts go live with no review.')
        expect(html).toContain('Check new comments each morning.')
        expect(html).toContain('>Create automation<')
    })

    test('an automation that may publish shows the caution beside the grant', () => {
        const html = renderToStaticMarkup(
            <Dialog open={true}>
                <AutomationFormContent
                    channels={[]}
                    initial={{ ...automation, allowedActions: ['draft', 'publish'] }}
                    locale="en"
                    pending={false}
                    timeZone="Europe/Paris"
                    onCancel={() => {}}
                    onSubmit={() => {}}
                />
            </Dialog>
        )

        const publishIndex = html.indexOf('automation-action-publish')
        expect(html.slice(publishIndex, publishIndex + 400)).toContain('aria-checked="true"')
        expect(html).toContain('Posts go live with no review.')
        expect(html).toContain('>Save<')
    })

    test('the trigger choice offers events, and an event automation opens on its event', () => {
        const created = renderToStaticMarkup(
            <Dialog open={true}>
                <AutomationFormContent
                    channels={[]}
                    initial={null}
                    locale="en"
                    pending={false}
                    timeZone="Europe/Paris"
                    onCancel={() => {}}
                    onSubmit={() => {}}
                />
            </Dialog>
        )
        expect(created).toContain('When an event happens')
        expect(created).not.toContain('New comment received')

        const editing = renderToStaticMarkup(
            <Dialog open={true}>
                <AutomationFormContent
                    channels={[]}
                    initial={{
                        ...automation,
                        triggerKind: 'event',
                        eventKind: 'feed_item',
                        schedule: null,
                    }}
                    locale="en"
                    pending={false}
                    timeZone="Europe/Paris"
                    onCancel={() => {}}
                    onSubmit={() => {}}
                />
            </Dialog>
        )
        expect(editing).toContain('New comment received')
        expect(editing).toContain('Publication fails')
        expect(editing).toContain('New RSS/Atom feed item')
        expect(editing).toContain('checked="" value="feed_item"')
    })
})

describe('AutomationRunsContent', () => {
    test('a completed run shows its summary, actions and tokens', () => {
        const html = renderToStaticMarkup(
            <AutomationRunsContent
                error={null}
                locale="en"
                pending={false}
                runs={[completedRun]}
                timeZone="Europe/Paris"
            />
        )

        expect(html).toContain('Completed')
        expect(html).toContain('Scheduled')
        expect(html).toContain('Replied to three comments as drafts.')
        expect(html).toContain('Created a draft reply')
        expect(html).toContain('Scheduled a post')
        expect(html).toContain('Tokens used:')
        expect(html).toContain('1,234')
    })

    test('a failed run shows what went wrong, and a budget run reads as budget reached', () => {
        const html = renderToStaticMarkup(
            <AutomationRunsContent
                error={null}
                locale="en"
                pending={false}
                runs={[
                    {
                        ...completedRun,
                        id: 'run-2',
                        status: 'failed',
                        triggeredBy: 'manual',
                        summary: null,
                        actionsTaken: [],
                        errorMessage: 'The channel answered 503.',
                    },
                    { ...completedRun, id: 'run-3', status: 'budget_exceeded' },
                ]}
                timeZone="Europe/Paris"
            />
        )

        expect(html).toContain('Failed')
        expect(html).toContain('What went wrong')
        expect(html).toContain('The channel answered 503.')
        expect(html).toContain('No actions taken')
        expect(html).toContain('Budget reached')
    })

    test('an event run reads as triggered by event', () => {
        const html = renderToStaticMarkup(
            <AutomationRunsContent
                error={null}
                locale="en"
                pending={false}
                runs={[
                    {
                        ...completedRun,
                        triggeredBy: 'event',
                        scheduledFor: null,
                        eventKind: 'comment_received',
                        eventKey: 'pub-1:comment-1',
                    },
                ]}
                timeZone="Europe/Paris"
            />
        )

        expect(html).toContain('Triggered by event')
    })

    test('an automation with no runs says so', () => {
        const html = renderToStaticMarkup(
            <AutomationRunsContent
                error={null}
                locale="en"
                pending={false}
                runs={[]}
                timeZone="Europe/Paris"
            />
        )

        expect(html).toContain('No runs yet.')
    })
})

const validFormFields: AutomationFormFields = {
    name: 'Morning comment check',
    instructions: 'Check new comments and draft replies.',
    triggerKind: 'schedule',
    daysOfWeek: [1],
    time: '09:30',
    maxActions: '5',
    tokenCap: '',
}

describe('validateAutomationForm time', () => {
    test('a cleared schedule time is rejected instead of scheduling midnight', () => {
        const result = validateAutomationForm({ ...validFormFields, time: '' })

        expect(result.ok).toBe(false)
        if (!result.ok) {
            expect(result.problems).toContain('Choose a time for the schedule.')
        }
    })

    test('an out-of-range schedule time is rejected', () => {
        for (const time of ['24:00', '09:60', '9:30']) {
            const result = validateAutomationForm({ ...validFormFields, time })
            expect(result.ok).toBe(false)
        }
    })

    test('an event automation needs an event kind and ignores the schedule fields', () => {
        const missing = validateAutomationForm({
            ...validFormFields,
            triggerKind: 'event',
            eventKind: null,
        })
        expect(missing.ok).toBe(false)
        if (!missing.ok) {
            expect(missing.problems).toContain('Choose which event this automation listens for.')
        }

        const chosen = validateAutomationForm({
            ...validFormFields,
            triggerKind: 'event',
            eventKind: 'feed_item',
            time: '',
            daysOfWeek: [],
        })
        expect(chosen.ok).toBe(true)
        if (chosen.ok) {
            expect(chosen.scheduleTime).toBeNull()
        }
    })

    test('a manual automation ignores a cleared time', () => {
        const result = validateAutomationForm({
            ...validFormFields,
            triggerKind: 'manual',
            time: '',
        })

        expect(result).toEqual({
            ok: true,
            scheduleTime: null,
            maxActionsPerRun: 5,
            perRunTokenCap: null,
        })
    })

    test('a valid schedule time parses to its hour and minute', () => {
        const result = validateAutomationForm(validFormFields)

        expect(result.ok).toBe(true)
        if (result.ok) {
            expect(result.scheduleTime).toEqual({ hour: 9, minute: 30 })
        }
    })
})

describe('validateAutomationForm token cap', () => {
    test('a negative or zero token cap is rejected instead of becoming unlimited', () => {
        for (const tokenCap of ['-5', '0', 'abc']) {
            const result = validateAutomationForm({ ...validFormFields, tokenCap })

            expect(result.ok).toBe(false)
            if (!result.ok) {
                expect(result.problems).toContain(
                    'Enter a whole number of 1 or more, or leave the field empty.'
                )
            }
        }
    })

    test('a blank token cap stays unlimited and a positive cap parses', () => {
        const blank = validateAutomationForm({ ...validFormFields, tokenCap: '' })
        expect(blank.ok && blank.perRunTokenCap).toBeNull()

        const capped = validateAutomationForm({ ...validFormFields, tokenCap: '500' })
        expect(capped.ok && capped.perRunTokenCap).toBe(500)
    })
})

describe('validateAutomationForm max actions', () => {
    test('max actions outside 1 to 1000 are rejected', () => {
        for (const maxActions of ['0', '-1', '1001', 'abc', '']) {
            const result = validateAutomationForm({ ...validFormFields, maxActions })

            expect(result.ok).toBe(false)
            if (!result.ok) {
                expect(result.problems).toContain('Enter a whole number between 1 and 1000.')
            }
        }
    })

    test('max actions of 1 and 1000 pass', () => {
        const one = validateAutomationForm({ ...validFormFields, maxActions: '1' })
        expect(one.ok && one.maxActionsPerRun).toBe(1)

        const thousand = validateAutomationForm({ ...validFormFields, maxActions: '1000' })
        expect(thousand.ok && thousand.maxActionsPerRun).toBe(1000)
    })
})

describe('automationRunErrorMessage', () => {
    test('a 429 budget refusal speaks in plain words', () => {
        expect(automationRunErrorMessage(new ApiError(429, 'budget_exceeded', 'raw'))).toBe(
            'Budget reached. The agent did not run.'
        )
    })

    test('a paused refusal speaks in plain words', () => {
        expect(automationRunErrorMessage(new ApiError(409, 'automation_paused', 'raw'))).toBe(
            'This automation is paused. Resume it to run it again.'
        )
        expect(automationRunErrorMessage(new ApiError(429, 'automations_paused', 'raw'))).toBe(
            'This automation is paused. Resume it to run it again.'
        )
    })

    test('any other 429 keeps a plain refusal sentence', () => {
        expect(automationRunErrorMessage(new ApiError(429, 'request_failed', 'raw'))).toBe(
            'This run did not start. Ask your administrator about automations.'
        )
    })
})
