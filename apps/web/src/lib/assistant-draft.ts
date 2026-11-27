import { assistantReferenceSpans, displayAssistantReferences } from '@postdot/core'

/** Projects the draft onto plain composer text while keeping selected references in its value. */
export function assistantDraft(raw: string) {
    const text = displayAssistantReferences(raw)
    let hidden = 0
    const spans = assistantReferenceSpans(raw).map(span => {
        const start = span.start - hidden
        const end = start + span.reference.title.length + 1
        hidden += span.end - span.start - (end - start)
        return { ...span, displayStart: start, displayEnd: end, hidden }
    })

    function rawOffset(offset: number) {
        const before = spans.findLast(span => span.displayEnd <= offset)
        return offset + (before?.hidden ?? 0)
    }

    function replace(start: number, end: number, replacement: string) {
        // If a person edits a reference's label, keep their text and drop its identity.
        const first = spans.find(span => span.displayStart < start && start < span.displayEnd)
        const last = spans.find(span => span.displayStart < end && end < span.displayEnd)
        const extended =
            start === end && /^[\p{L}\p{N}_]/u.test(replacement)
                ? spans.find(span => span.displayEnd === start)
                : undefined
        const left = first?.displayStart ?? extended?.displayStart ?? start
        const right = last?.displayEnd ?? end
        return (
            raw.slice(0, rawOffset(left)) +
            text.slice(left, start) +
            replacement +
            text.slice(end, right) +
            raw.slice(rawOffset(right))
        )
    }

    return {
        text,
        replace,
        hasReference(start: number, end: number) {
            return spans.some(span => span.displayStart < end && span.displayEnd > start)
        },
        edit(next: string) {
            let start = 0
            while (start < text.length && text[start] === next[start]) start++
            let oldEnd = text.length
            let newEnd = next.length
            while (oldEnd > start && newEnd > start && text[oldEnd - 1] === next[newEnd - 1]) {
                oldEnd--
                newEnd--
            }
            return replace(start, oldEnd, next.slice(start, newEnd))
        },
    }
}
