import type {
    AssistantMessage,
    AssistantMessageEvent,
    AssistantMessageEventStream,
} from '@earendil-works/pi-ai'

/**
 * The message field that records how long the model reasoned, in milliseconds. pi-ai only times the
 * whole response (`durationMs`), which also counts waiting, answering and tool-call streaming.
 */
export const reasoningDurationField = 'reasoningDurationMs'

type TimedMessage = AssistantMessage & { [reasoningDurationField]?: number }

/**
 * Times the model's reasoning: the sum, over its thinking blocks, of the time from each block's
 * `thinking_start` to its `thinking_end`. The running total is written on the shared partial at each
 * block end, so live progress and the committed message carry the same number. A message whose
 * reasoning arrived without these events has no time.
 */
export function timeReasoning(
    stream: AssistantMessageEventStream,
    now: () => number = () => performance.now()
): AssistantMessageEventStream {
    const events: AsyncIterable<AssistantMessageEvent> = {
        [Symbol.asyncIterator]: stream[Symbol.asyncIterator].bind(stream),
    }
    const open = new Map<number, number>()
    let total: number | undefined
    const close = (index: number, at: number) => {
        const started = open.get(index)
        if (started === undefined) return
        open.delete(index)
        total = (total ?? 0) + Math.max(0, at - started)
    }
    const record = (message: TimedMessage) => {
        if (total !== undefined) message[reasoningDurationField] = Math.round(total)
    }
    const observe = (event: AssistantMessageEvent) => {
        const at = now()
        switch (event.type) {
            case 'thinking_start':
                open.set(event.contentIndex, at)
                return
            case 'thinking_end':
                close(event.contentIndex, at)
                record(event.partial)
                return
            case 'text_start':
            case 'toolcall_start':
                // A provider that skips `thinking_end` still stops reasoning once it answers.
                if (open.size > 0) {
                    for (const index of open.keys()) close(index, at)
                    record(event.partial)
                }
                return
            case 'done':
            case 'error':
                for (const index of open.keys()) close(index, at)
                record(event.type === 'done' ? event.message : event.error)
                return
            default:
                return
        }
    }
    Object.defineProperty(stream, Symbol.asyncIterator, {
        configurable: true,
        value: async function* () {
            for await (const event of events) {
                observe(event)
                yield event
            }
        },
    })
    return stream
}
