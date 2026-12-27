import { expect, test } from 'bun:test'

import { assistantAllTools } from './assistant-tools'
import { openToolsSpec, toolsOfSubject, waitingToolNames } from './tool-loading'
import { withoutEmptyOptions } from './tool-support'

test('every waiting tool exists and one subject brings it', () => {
    const names = new Set(assistantAllTools.map(tool => tool.name))
    const reachable = openToolsSpec.parameters.properties.subject.enum.flatMap(toolsOfSubject)
    expect([...waitingToolNames].filter(name => !names.has(name))).toEqual([])
    expect(new Set(reachable)).toEqual(new Set(waitingToolNames))
    for (const subject of openToolsSpec.parameters.properties.subject.enum)
        expect(openToolsSpec.description).toContain(subject)
    expect(toolsOfSubject('constructor')).toEqual([])
})

test('a conversation starts well under the 64 tools some providers accept', () => {
    const offered = assistantAllTools.filter(tool => !waitingToolNames.has(tool.name))
    // Memory, guidelines, the web, pictures and the browser come on top.
    expect(offered.length).toBeLessThanOrEqual(42)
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
