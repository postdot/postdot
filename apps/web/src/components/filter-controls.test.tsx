import { expect, test } from 'bun:test'

import { renderToStaticMarkup } from 'react-dom/server'

import { LanguageProvider } from '@/lib/i18n'

import { ActiveFilters, selectionWithoutValue, type FilterGroup } from './filter-controls'

function fileTypeGroup(selected: readonly string[]): FilterGroup {
    return {
        id: 'file-type',
        label: 'File type',
        anyValue: 'all',
        onChange: () => {},
        options: [
            { label: 'All', value: 'all' },
            { label: 'Images', value: 'image' },
            { label: 'Videos', value: 'video' },
        ],
        selected,
    }
}

test('an active condition shows its own remove control and nothing when idle', () => {
    const active = renderToStaticMarkup(
        <LanguageProvider>
            <ActiveFilters groups={[fileTypeGroup(['video'])]} />
        </LanguageProvider>
    )
    // The control is named for a person and for the screen: "File type Videos".
    expect(active).toContain('Remove filter File type Videos')
    expect(active).toContain('Videos')

    const idle = renderToStaticMarkup(
        <LanguageProvider>
            <ActiveFilters groups={[fileTypeGroup(['all'])]} />
        </LanguageProvider>
    )
    expect(idle).toBe('')
})

test('removing the last single-choice condition falls back to any value', () => {
    expect(selectionWithoutValue(fileTypeGroup(['video']), 'video')).toEqual(['all'])
})

test('removing one choice of a multiple group keeps the others', () => {
    const tags: FilterGroup = {
        id: 'tags',
        label: 'Tags',
        multiple: true,
        onChange: () => {},
        options: [
            { label: 'Launch', value: 'launch' },
            { label: 'Release', value: 'release' },
        ],
        selected: ['launch', 'release'],
    }
    expect(selectionWithoutValue(tags, 'launch')).toEqual(['release'])
})

test('removing the only condition of a group without any value clears it', () => {
    const state: FilterGroup = {
        id: 'state',
        label: 'State',
        onChange: () => {},
        options: [{ label: 'Drafts', value: 'draft' }],
        selected: ['draft'],
    }
    expect(selectionWithoutValue(state, 'draft')).toEqual([])
})
