/* cspell:ignore schd stts */
import { describe, expect, test } from 'bun:test'

import {
    assistantSlashCommands,
    detectAssistantSlashQuery,
    filterSlashCommands,
    isAssistantSlashCommandAvailable,
} from './assistant-slash-commands'

const names = (commands: readonly { readonly name: string }[]) => commands.map(({ name }) => name)

describe('detectAssistantSlashQuery', () => {
    test('reads the query from a draft that is only a slash token', () => {
        expect(detectAssistantSlashQuery('/')).toBe('')
        expect(detectAssistantSlashQuery('/im')).toBe('im')
        expect(detectAssistantSlashQuery('/ID')).toBe('ID')
    })

    test('ignores slash tokens in prose, and drafts that left the token', () => {
        expect(detectAssistantSlashQuery('')).toBeNull()
        expect(detectAssistantSlashQuery('hello /im')).toBeNull()
        expect(detectAssistantSlashQuery('/im ')).toBeNull()
        expect(detectAssistantSlashQuery('/im\nnext')).toBeNull()
        expect(detectAssistantSlashQuery(' /im')).toBeNull()
    })
})

describe('filterSlashCommands', () => {
    test('offers every available command in catalog order for an empty query', () => {
        expect(filterSlashCommands('', { imageGenerationEnabled: true })).toEqual(
            assistantSlashCommands
        )
    })

    test('ranks a command name that starts with the query first', () => {
        expect(names(filterSlashCommands('im', { imageGenerationEnabled: true }))[0]).toBe('image')
        expect(names(filterSlashCommands('id', { imageGenerationEnabled: true }))[0]).toBe('idea')
        expect(names(filterSlashCommands('sch', { imageGenerationEnabled: true }))[0]).toBe(
            'schedule'
        )
    })

    test('ranks a name that starts with the query above one that merely contains it', () => {
        const matches = names(filterSlashCommands('a', { imageGenerationEnabled: true }))
        expect(matches[0]).toBe('adapt')
        expect(matches.indexOf('draft')).toBeGreaterThan(0)
    })

    test('ranks a command name above a description word matching the query', () => {
        const matches = names(filterSlashCommands('s', { imageGenerationEnabled: true }))
        expect(matches.slice(0, 2).toSorted()).toEqual(['schedule', 'stats'])
        expect(matches.indexOf('queue')).toBeGreaterThan(1)
    })

    test('matches a name that contains the query', () => {
        expect(names(filterSlashCommands('mage', { imageGenerationEnabled: true }))).toEqual([
            'image',
        ])
    })

    test('matches the letters of the query in order inside a name', () => {
        expect(names(filterSlashCommands('schd', { imageGenerationEnabled: true }))[0]).toBe(
            'schedule'
        )
        expect(names(filterSlashCommands('stts', { imageGenerationEnabled: true }))[0]).toBe(
            'stats'
        )
    })

    test('matches the description words behind a command', () => {
        expect(names(filterSlashCommands('performance', { imageGenerationEnabled: true }))[0]).toBe(
            'stats'
        )
        expect(names(filterSlashCommands('picture', { imageGenerationEnabled: true }))[0]).toBe(
            'image'
        )
    })

    test('ignores case', () => {
        const lower = names(filterSlashCommands('im', { imageGenerationEnabled: true }))
        expect(names(filterSlashCommands('IM', { imageGenerationEnabled: true }))).toEqual(lower)
        expect(names(filterSlashCommands('Im', { imageGenerationEnabled: true }))).toEqual(lower)
        expect(names(filterSlashCommands('performance', { imageGenerationEnabled: true }))).toEqual(
            names(filterSlashCommands('PERFORMANCE', { imageGenerationEnabled: true }))
        )
    })

    test('drops a command whose English words contain the query nowhere', () => {
        expect(filterSlashCommands('zzz', { imageGenerationEnabled: true })).toEqual([])
    })
})

describe('image generation gating', () => {
    test('withholds /image while the Labs feature is off', () => {
        expect(names(filterSlashCommands('image'))).toEqual([])
        expect(names(filterSlashCommands('', {}))).not.toContain('image')
        expect(names(filterSlashCommands('', { imageGenerationEnabled: false }))).not.toContain(
            'image'
        )
    })

    test('keeps every other command available without the Labs feature', () => {
        expect(names(filterSlashCommands('', { imageGenerationEnabled: false }))).toEqual(
            names(assistantSlashCommands.filter(command => command.id !== 'image'))
        )
    })

    test('judges availability from the command itself', () => {
        const image = assistantSlashCommands.find(command => command.id === 'image')
        const draft = assistantSlashCommands.find(command => command.id === 'draft')
        if (!image || !draft) throw new Error('the catalog lost a command')
        expect(isAssistantSlashCommandAvailable(image, { imageGenerationEnabled: true })).toBe(true)
        expect(isAssistantSlashCommandAvailable(image)).toBe(false)
        expect(isAssistantSlashCommandAvailable(draft)).toBe(true)
    })
})

describe('catalog', () => {
    test('names each command once and always gives it a prompt to insert', () => {
        expect(new Set(names(assistantSlashCommands)).size).toBe(assistantSlashCommands.length)
        for (const command of assistantSlashCommands) {
            expect(command.prompt.length).toBeGreaterThan(0)
            expect(command.descriptionKey.startsWith('assistant_slash_command_')).toBe(true)
        }
    })
})
