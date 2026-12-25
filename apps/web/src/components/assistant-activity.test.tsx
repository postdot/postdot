import { expect, test } from 'bun:test'

import { renderToStaticMarkup } from 'react-dom/server'

import {
    AssistantLiveActivity,
    AssistantReasoningBlock,
    AssistantReasoningContent,
    AssistantToolRow,
    formatActivityDuration,
} from './assistant-activity'

test('formats activity durations in seconds and minutes', () => {
    expect(formatActivityDuration(0)).toBe('0s')
    expect(formatActivityDuration(24)).toBe('24s')
    expect(formatActivityDuration(60)).toBe('1m')
    expect(formatActivityDuration(125)).toBe('2m 5s')
})

test('shows the logo thinking beside its word, and adds an elapsed timer after three seconds', () => {
    const fresh = renderToStaticMarkup(
        <AssistantLiveActivity
            running
            pendingSendStartedAt={Date.now()}
            activity={null}
            clockOffsetMs={0}
            reasoningPartial=""
            partial=""
        />
    )
    expect(fresh).toContain('data-assistant-activity="thinking"')
    expect(fresh).toContain('data-assistant-gesture="thinking"')
    expect(fresh).toContain('Thinking…')

    const elapsed = renderToStaticMarkup(
        <AssistantLiveActivity
            running
            pendingSendStartedAt={null}
            activity={{ phase: 'thinking', startedAt: Date.now() - 24_500 }}
            clockOffsetMs={0}
            reasoningPartial=""
            partial=""
        />
    )
    expect(elapsed).toContain('Thinking 24s')
})

test('renders live Reasoning expandable when summaries exist and collapsed after completion', () => {
    const liveReasoning = renderToStaticMarkup(
        <AssistantLiveActivity
            running
            pendingSendStartedAt={null}
            activity={{ phase: 'reasoning', startedAt: Date.now() - 12_500, hasReasoning: true }}
            clockOffsetMs={0}
            reasoningPartial="Checking channel schedules first."
            partial=""
        />
    )
    expect(liveReasoning).toContain('data-assistant-activity="reasoning"')
    expect(liveReasoning).toContain('Reasoning 12s')
    expect(liveReasoning).toContain('aria-expanded="false"')
    expect(liveReasoning).not.toContain('Checking channel schedules first.')

    const completed = renderToStaticMarkup(
        <AssistantReasoningBlock
            reasoning="Reviewed all drafts across channels."
            reasoningDurationMs={41_000}
        />
    )
    expect(completed).toContain('Thought for 41s')
    expect(completed).toContain('aria-expanded="false"')
    expect(completed).not.toContain('Reviewed all drafts across channels.')

    const redacted = renderToStaticMarkup(<AssistantReasoningBlock reasoningDurationMs={18_000} />)
    expect(redacted).toContain('Thought for 18s')
    expect(redacted).not.toContain('<button')
})

test('renders live, done and failed tool rows with grouping count', () => {
    const running = renderToStaticMarkup(
        <AssistantToolRow
            name="list_channels"
            label="publications"
            isReadTool
            count={3}
            formattedCount="3"
            status="running"
        />
    )
    expect(running).toContain('data-assistant-tool-status="running"')
    expect(running).toContain('Looking up: publications…')
    expect(running).toContain('(3×)')
    expect(running).toContain('data-assistant-gesture="reading"')

    const done = renderToStaticMarkup(
        <AssistantToolRow
            name="list_channels"
            label="publications"
            isReadTool
            count={3}
            formattedCount="3"
            status="done"
        />
    )
    expect(done).toContain('data-assistant-tool-status="done"')
    expect(done).toContain('Looked up: publications')
    expect(done).toContain('(3×)')

    const failed = renderToStaticMarkup(
        <AssistantToolRow
            name="list_channels"
            label="publications"
            isReadTool
            count={1}
            formattedCount="1"
            status="failed"
        />
    )
    expect(failed).toContain('data-assistant-tool-status="failed"')
    expect(failed).toContain('text-destructive')
})

test('measures elapsed time on the server clock when the browser clock is skewed', () => {
    // The browser runs 30 seconds behind the server; the server started 5 seconds ago.
    const serverNow = Date.now() + 30_000
    const skewed = renderToStaticMarkup(
        <AssistantLiveActivity
            running
            pendingSendStartedAt={null}
            activity={{ phase: 'thinking', startedAt: serverNow - 5_000 }}
            clockOffsetMs={30_000}
            reasoningPartial=""
            partial=""
        />
    )
    expect(skewed).toContain('Thinking 5s')
})

test('shows the server reasoning time while answering, or no number when unknown', () => {
    const timed = renderToStaticMarkup(
        <AssistantLiveActivity
            running
            pendingSendStartedAt={null}
            activity={{
                phase: 'answering',
                startedAt: Date.now() - 60_000,
                hasReasoning: true,
                reasoningDurationMs: 4_200,
            }}
            clockOffsetMs={0}
            reasoningPartial="Plan the reply."
            partial="Hello"
        />
    )
    expect(timed).toContain('Thought for 4s')

    const unknownTime = renderToStaticMarkup(
        <AssistantLiveActivity
            running
            pendingSendStartedAt={null}
            activity={{ phase: 'answering', startedAt: Date.now() - 60_000, hasReasoning: true }}
            clockOffsetMs={0}
            reasoningPartial="Plan the reply."
            partial="Hello"
        />
    )
    expect(unknownTime).toContain('>Thought<')
    expect(unknownTime).not.toContain('Thought for')

    const settling = renderToStaticMarkup(
        <AssistantLiveActivity
            running
            pendingSendStartedAt={null}
            activity={{ phase: 'answering', startedAt: Date.now() - 600_000 }}
            clockOffsetMs={0}
            reasoningPartial=""
            partial=""
        />
    )
    expect(settling).toBe('')
})

test('marks reasoning the server shortened', () => {
    const shortened = renderToStaticMarkup(
        <AssistantReasoningContent id="r" text="First part" truncated />
    )
    expect(shortened).toContain('data-assistant-reasoning-truncated="true"')
    expect(shortened).toContain('Reasoning shortened for display')
    expect(renderToStaticMarkup(<AssistantReasoningContent id="r" text="All" />)).not.toContain(
        'data-assistant-reasoning-truncated'
    )
})
