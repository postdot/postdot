import { expect, test } from 'bun:test'

import { assistantAllTools } from './assistant-tools'
import {
    dotWaitingToolNames,
    openToolsSpec,
    openToolsSpecForDot,
    toolsOfSubject,
    waitingToolNames,
} from './tool-loading'
import { withoutEmptyOptions } from './tool-support'

test('every waiting tool exists and one subject brings it', () => {
    const names = new Set(assistantAllTools.map(tool => tool.name))
    const reachable = openToolsSpec.parameters.properties.subject.enum.flatMap(subject =>
        toolsOfSubject(subject)
    )
    expect([...waitingToolNames].filter(name => !names.has(name))).toEqual([])
    expect(new Set(reachable)).toEqual(new Set(waitingToolNames))
    for (const subject of openToolsSpec.parameters.properties.subject.enum)
        expect(openToolsSpec.description).toContain(subject)
    expect(toolsOfSubject('constructor')).toEqual([])
})

test('every tool a bot waits for exists and its own subjects bring it, without taking the Assistant’s', () => {
    const names = new Set(assistantAllTools.map(tool => tool.name))
    const dotSpec = openToolsSpecForDot(() => true)
    const reachable = dotSpec.parameters.properties.subject.enum.flatMap(subject =>
        toolsOfSubject(subject, true)
    )
    expect([...dotWaitingToolNames].filter(name => !names.has(name))).toEqual([])
    expect(new Set(reachable)).toEqual(new Set(dotWaitingToolNames))
    for (const subject of dotSpec.parameters.properties.subject.enum)
        expect(dotSpec.description).toContain(subject)
    // The second ask stays at hand for the Assistant, and connecting is a first ask for both.
    expect(dotWaitingToolNames.has('edit_design')).toBe(true)
    expect(waitingToolNames.has('edit_design')).toBe(false)
    expect(toolsOfSubject('design', true)).toContain('edit_design')
    expect(toolsOfSubject('design')).toEqual([])
    expect(waitingToolNames.has('ask_connection')).toBe(false)
    expect(dotWaitingToolNames.has('ask_connection')).toBe(false)
    // Named by the context of a turn, or said in passing: callable at once.
    expect(dotWaitingToolNames.has('use_method')).toBe(false)
    expect(dotWaitingToolNames.has('keep_language')).toBe(false)
})

test('a conversation starts well under the 64 tools some providers accept', () => {
    const offered = assistantAllTools.filter(tool => !waitingToolNames.has(tool.name))
    // Memory, guidelines, the web, pictures and the browser come on top.
    // ask_connection is always among them: connecting is a first ask.
    expect(offered.length).toBeLessThanOrEqual(43)
})

test('drops options filled with nothing and keeps what means something', () => {
    const parameters = {
        properties: {
            text: { type: 'string' },
            firstComment: { type: 'string', minLength: 1 },
            thread: { type: 'array', minItems: 1 },
            tags: { type: 'array' },
            maxRuns: { type: ['integer', 'null'] },
            title: { type: 'string' },
        },
        required: ['text'],
    }
    expect(
        withoutEmptyOptions(
            { text: '', firstComment: '', thread: [], tags: [], maxRuns: null, title: null },
            parameters
        )
    ).toEqual({ text: '', tags: [], maxRuns: null })
})
