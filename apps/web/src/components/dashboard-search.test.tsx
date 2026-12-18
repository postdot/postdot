import { expect, test } from 'bun:test'

import {
    connectAgentMatches,
    getStartedMatches,
    paletteQueryOnOpen,
    switchWorkspaceMatches,
} from './dashboard-search'

test('command palette matches the connect action by title words', () => {
    expect(connectAgentMatches('connect agent')).toBe(true)
    expect(connectAgentMatches('connect your agent')).toBe(true)
    expect(connectAgentMatches('CONNECT')).toBe(true)
})

test('command palette matches the connect action by synonym', () => {
    expect(connectAgentMatches('assistant mcp')).toBe(true)
    expect(connectAgentMatches('oauth sign in')).toBe(true)
})

test('reopening the palette clears the previous query', () => {
    expect(paletteQueryOnOpen(true, false, '?assistant')).toBe('')
    expect(paletteQueryOnOpen(true, true, 'constellation')).toBe('constellation')
    expect(paletteQueryOnOpen(false, true, 'constellation')).toBe('constellation')
})

test('command palette matches the Get started action by its title words', () => {
    expect(getStartedMatches('get started')).toBe(true)
    expect(getStartedMatches('started')).toBe(true)
    expect(getStartedMatches('calendar')).toBe(false)
    expect(getStartedMatches('')).toBe(false)
})

test('command palette does not match unrelated queries', () => {
    expect(connectAgentMatches('calendar')).toBe(false)
    expect(connectAgentMatches('xyz nothing')).toBe(false)
    expect(connectAgentMatches('')).toBe(false)
})

test('command palette matches the switch workspace command by its title words', () => {
    expect(switchWorkspaceMatches('switch workspace')).toBe(true)
    expect(switchWorkspaceMatches('switch')).toBe(true)
    expect(switchWorkspaceMatches('WORKSPACE')).toBe(true)
    expect(switchWorkspaceMatches('calendar')).toBe(false)
    expect(switchWorkspaceMatches('')).toBe(false)
})
