import { describe, expect, test } from 'bun:test'

import { workspaceSection } from './dashboard-sidebar'

describe('workspace section for post detail routes', () => {
    const publicationDetail = '/dashboard/projects/project-1/publications/publication-1'
    const postDetail = '/dashboard/projects/project-1/posts/post-1'

    test('a detail reached from the queue belongs to the queue', () => {
        expect(workspaceSection(publicationDetail)).toBe('queue')
        expect(workspaceSection(postDetail)).toBe('queue')
    })

    test('a detail reached from the calendar belongs to the overview (PUB-14)', () => {
        expect(workspaceSection(publicationDetail, true)).toBe('overview')
        expect(workspaceSection(postDetail, true)).toBe('overview')
    })

    test('the calendar flag does not move other routes', () => {
        expect(workspaceSection('/dashboard/projects/project-1/queue', true)).toBe('queue')
        expect(workspaceSection('/dashboard/projects/project-1/publications/new', true)).toBe(
            'new-publication'
        )
    })
})
