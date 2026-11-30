import { describe, expect, test } from 'bun:test'

import { AssistantFrameTracker, renderEntry } from './view'

const user = {
    id: 7,
    kind: 'pi.user',
    model: [{ role: 'user', content: '[Studio context: project p1]\nCancel the newsletter.' }],
}
const call = {
    id: 9,
    kind: 'pi.assistant',
    model: [
        {
            role: 'assistant',
            content: [
                {
                    type: 'toolCall',
                    id: 'call_1',
                    name: 'cancel_publications',
                    arguments: { publicationIds: ['a'] },
                },
            ],
            stopReason: 'toolUse',
        },
    ],
}

describe('assistant view', () => {
    test('hides the Studio context line from the person', () => {
        expect(renderEntry({ ...user, id: '7' })).toEqual({
            id: '7',
            role: 'user',
            text: 'Cancel the newsletter.',
        })
    })

    test('shows the error message without model-only markers', () => {
        const error = renderEntry({
            id: '8',
            kind: 'pi.tool-result',
            model: [
                {
                    role: 'toolResult',
                    isError: true,
                    toolCallId: 'call_1',
                    content: [
                        {
                            type: 'text',
                            text: 'Not done: <untrusted_data source="read_publication">No access</untrusted_data>',
                        },
                    ],
                    details: { displayError: 'Not done: No access' },
                },
            ],
        })
        expect(error).toMatchObject({ text: 'Not done: No access', isError: true })
    })

    test('sends each entry once, numeric ids included', () => {
        const tracker = new AssistantFrameTracker(new Set(['cancel_publications']))
        const first = tracker.next({ entries: [user], docs: {} })
        expect(first?.entries?.map(entry => entry.id)).toEqual(['7'])
        expect(first?.running).toBe(false)
        expect(tracker.next({ entries: [user], docs: {} })).toBeNull()
    })

    test('streams only the appended text of the answer being written', () => {
        const tracker = new AssistantFrameTracker(new Set())
        tracker.next({ entries: [], docs: {} })
        const live = (text: string) => ({
            'pi.live': {
                run: {},
                generation: { attempt: 1, message: { content: [{ type: 'text', text }] } },
            },
        })
        expect(tracker.next({ entries: [], docs: live('Hel') })?.partial).toEqual({
            reset: false,
            append: 'Hel',
        })
        expect(tracker.next({ entries: [], docs: live('Hello') })?.partial).toEqual({
            reset: false,
            append: 'lo',
        })
        expect(tracker.next({ entries: [], docs: live('Bye') })?.partial).toEqual({
            reset: true,
            append: 'Bye',
        })
    })

    test('turns a parked call into an approval card with its arguments', () => {
        const tracker = new AssistantFrameTracker(new Set(['cancel_publications']))
        const frame = tracker.next({
            entries: [user, call],
            docs: {
                'pi.live': {
                    run: {},
                    tools: [
                        {
                            callId: 'call_1',
                            name: 'cancel_publications',
                            status: 'sleeping',
                            taskId: 3,
                        },
                    ],
                },
            },
        })
        expect(frame?.approvals).toEqual([
            {
                callId: 'call_1',
                name: 'cancel_publications',
                arguments: { publicationIds: ['a'] },
            },
        ])
    })
})
