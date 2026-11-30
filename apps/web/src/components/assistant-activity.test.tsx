import { expect, test } from 'bun:test'

import { renderToStaticMarkup } from 'react-dom/server'

import {
    AssistantLiveActivity,
    AssistantReasoningBlock,
    AssistantToolRow,
    formatActivityDuration,
} from './assistant-activity'

test('formats activity durations in seconds and minutes', () => {
    expect(formatActivityDuration(0)).toBe('0s')
    expect(formatActivityDuration(24)).toBe('24s')
    expect(formatActivityDuration(60)).toBe('1m')
    expect(formatActivityDuration(125)).toBe('2m 5s')
})

test('renders Thinking shimmer and adds elapsed timer after three seconds', () => {
    const fresh = renderToStaticMarkup(
        <AssistantLiveActivity
            running
            pendingSendStartedAt={Date.now()}
            activity={null}
            reasoningPartial=""
            partial=""
        />
    )
    expect(fresh).toContain('data-assistant-activity="thinking"')
    expect(fresh).toContain('assistant-activity-shimmer')
    expect(fresh).toContain('Thinking…')

    const elapsed = renderToStaticMarkup(
        <AssistantLiveActivity
            running
            pendingSendStartedAt={null}
            activity={{ phase: 'thinking', startedAt: Date.now() - 24_500 }}
            reasoningPartial=""
            partial=""
        />
    )
    expect(elapsed).toContain('Thinking · 24s')
})

test('renders live Reasoning expandable when summaries exist and collapsed after completion', () => {
    const liveReasoning = renderToStaticMarkup(
        <AssistantLiveActivity
            running
            pendingSendStartedAt={null}
            activity={{ phase: 'reasoning', startedAt: Date.now() - 12_500, hasReasoning: true }}
            reasoningPartial="Checking channel schedules first."
            partial=""
        />
    )
    expect(liveReasoning).toContain('data-assistant-activity="reasoning"')
    expect(liveReasoning).toContain('Reasoning · 12s')
    expect(liveReasoning).toContain('aria-expanded="false"')
    expect(liveReasoning).not.toContain('Checking channel schedules first.')

    const completed = renderToStaticMarkup(
        <AssistantReasoningBlock
            reasoning="Reviewed all drafts across channels."
            durationMs={41_000}
        />
    )
    expect(completed).toContain('Thought for 41s')
    expect(completed).toContain('aria-expanded="false"')
    expect(completed).not.toContain('Reviewed all drafts across channels.')

    const redacted = renderToStaticMarkup(<AssistantReasoningBlock durationMs={18_000} />)
    expect(redacted).toContain('Thought for 18s')
    expect(redacted).not.toContain('<button')
})

test('renders live, done and failed tool rows with grouping count', () => {
    const running = renderToStaticMarkup(
        <AssistantToolRow
            label="publications"
            isReadTool
            count={3}
            formattedCount="3"
            status="running"
        />
    )
    expect(running).toContain('data-assistant-tool-status="running"')
    expect(running).toContain('Looking up: publications…')
    expect(running).toContain('· 3×')
    expect(running).toContain('assistant-activity-shimmer')

    const done = renderToStaticMarkup(
        <AssistantToolRow
            label="publications"
            isReadTool
            count={3}
            formattedCount="3"
            status="done"
        />
    )
    expect(done).toContain('data-assistant-tool-status="done"')
    expect(done).toContain('Looked up: publications')
    expect(done).toContain('· 3×')

    const failed = renderToStaticMarkup(
        <AssistantToolRow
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
