import { expect, test } from 'bun:test'

import {
    assistantGestures,
    gestureOfTool,
    type GestureMotion,
    type GestureNode,
} from './assistant-gestures'

function motionsOf(nodes: readonly GestureNode[]): GestureMotion[] {
    return nodes.flatMap(node => [
        ...(node.motion ? [node.motion] : []),
        ...(node.shape === 'group' ? motionsOf(node.nodes) : []),
    ])
}

test('every gesture moves, and each motion runs from its start to its end', () => {
    for (const [name, nodes] of Object.entries(assistantGestures)) {
        const motions = motionsOf(nodes)
        expect(motions.length, name).toBeGreaterThan(0)
        for (const { steps } of motions) {
            const times = steps.map(({ at }) => at)
            expect(times[0], name).toBe(0)
            expect(times.at(-1), name).toBe(1)
            expect(times, name).toEqual([...times].sort((a, b) => a - b))
        }
    }
})

test('a loop ends where it began, unless it comes back or fades out', () => {
    for (const [name, nodes] of Object.entries(assistantGestures))
        for (const { steps, alternate } of motionsOf(nodes)) {
            const { at: _start, ...first } = steps[0]!
            const { at: _end, ...last } = steps.at(-1)!
            const hidden = last.opacity === 0 || first.opacity === 0
            const appears = first.scale === 0 || first.drawn === 0
            if (!alternate && !hidden && !appears) expect(last, name).toEqual(first)
        }
})

test('a tool is searched, read or written with', () => {
    expect(gestureOfTool('search', true)).toBe('searching')
    expect(gestureOfTool('web_search', false)).toBe('searching')
    expect(gestureOfTool('read_publication', true)).toBe('reading')
    expect(gestureOfTool('create_draft', false)).toBe('writing')
})
