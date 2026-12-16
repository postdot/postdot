import { describe, expect, test } from 'bun:test'

import { shouldShowInboxToolbar } from './inbox-page'

// ADR-103 §2: filters appear only when there is something to filter. A project
// with zero comments shows one quiet empty state and no toolbar at all.
describe('shouldShowInboxToolbar', () => {
    test('hides the toolbar when the project has no comments', () => {
        expect(
            shouldShowInboxToolbar({ filtered: false, isError: false, isPending: false, total: 0 })
        ).toBe(false)
    })

    test('shows the toolbar once comments exist', () => {
        expect(
            shouldShowInboxToolbar({ filtered: false, isError: false, isPending: false, total: 3 })
        ).toBe(true)
    })

    test('keeps the toolbar while a filter narrows an empty result', () => {
        expect(
            shouldShowInboxToolbar({ filtered: true, isError: false, isPending: false, total: 0 })
        ).toBe(true)
    })

    test('hides the toolbar while the first load is pending', () => {
        expect(
            shouldShowInboxToolbar({ filtered: false, isError: false, isPending: true, total: 0 })
        ).toBe(false)
    })

    test('hides the toolbar on error so the retry state stands alone', () => {
        expect(
            shouldShowInboxToolbar({ filtered: true, isError: true, isPending: false, total: 0 })
        ).toBe(false)
    })
})
