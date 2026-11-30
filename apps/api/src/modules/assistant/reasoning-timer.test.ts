import { describe, expect, test } from 'bun:test'

import {
    createAssistantMessageEventStream,
    type AssistantMessage,
    type AssistantMessageEvent,
} from '@earendil-works/pi-ai'

import { reasoningDurationField, timeReasoning } from './reasoning-timer'

const message = (): AssistantMessage =>
    ({
        role: 'assistant',
        content: [],
        api: 'openai-completions',
        provider: 'test',
        model: 'test',
        usage: {
            input: 0,
            output: 0,
            cacheRead: 0,
            cacheWrite: 0,
            totalTokens: 0,
            cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
        },
        stopReason: 'stop',
        timestamp: Date.now(),
    }) as AssistantMessage

async function run(
    events: (partial: AssistantMessage) => AssistantMessageEvent[],
    times: number[]
) {
    const partial = message()
    const stream = createAssistantMessageEventStream()
    const clock = [...times]
    const timed = timeReasoning(stream, () => clock.shift() ?? 0)
    for (const event of events(partial)) stream.push(event)
    stream.end()
    const seen: (number | undefined)[] = []
    for await (const event of timed) {
        if (event.type !== 'done' && event.type !== 'error')
            seen.push(
                (event.partial as unknown as Record<string, unknown>)[
                    reasoningDurationField
                ] as number
            )
    }
    return { seen, result: (await timed.result()) as unknown as Record<string, unknown> }
}

describe('reasoning timer', () => {
    test('sums each thinking block from its start to its end, not the whole response', async () => {
        const { seen, result } = await run(
            partial => [
                { type: 'start', partial },
                { type: 'thinking_start', contentIndex: 0, partial },
                { type: 'thinking_delta', contentIndex: 0, delta: 'Plan', partial },
                { type: 'thinking_end', contentIndex: 0, content: 'Plan', partial },
                { type: 'text_start', contentIndex: 1, partial },
                { type: 'text_end', contentIndex: 1, content: 'Hi', partial },
                { type: 'thinking_start', contentIndex: 2, partial },
                { type: 'thinking_end', contentIndex: 2, content: 'More', partial },
                { type: 'done', reason: 'stop', message: partial },
            ],
            [0, 1_000, 2_000, 4_000, 5_000, 9_000, 9_500, 10_500, 60_000]
        )
        // Block one: 1,000 to 4,000; block two: 9,500 to 10,500.
        expect(result[reasoningDurationField]).toBe(4_000)
        expect(seen.at(3)).toBe(3_000)
    })

    test('closes reasoning when the answer starts without a thinking end', async () => {
        const { result } = await run(
            partial => [
                { type: 'thinking_start', contentIndex: 0, partial },
                { type: 'toolcall_start', contentIndex: 1, partial },
                { type: 'done', reason: 'toolUse', message: partial },
            ],
            [100, 1_600, 9_000]
        )
        expect(result[reasoningDurationField]).toBe(1_500)
    })

    test('leaves a response without reasoning events without a time', async () => {
        const { result } = await run(
            partial => [
                { type: 'text_start', contentIndex: 0, partial },
                { type: 'done', reason: 'stop', message: partial },
            ],
            [0, 5_000]
        )
        expect(reasoningDurationField in result).toBe(false)
    })
})
