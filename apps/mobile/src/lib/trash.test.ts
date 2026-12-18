import { describe, expect, it } from 'bun:test'

import {
    canRestoreTrashedPost,
    fillTrashTemplate,
    trashedPostTitle,
    type ProjectPostPolicy,
    type TrashedPost,
} from './trash'

function post(overrides: Partial<TrashedPost> = {}): TrashedPost {
    return {
        id: 'post-1',
        projectId: 'project-1',
        title: 'Tide tables',
        sourceExcerpt: 'Opening words',
        createdAt: 1,
        deletedAt: 2,
        purgeAt: 3,
        deletedBy: null,
        publications: [],
        ...overrides,
    }
}

const permissions: ProjectPostPolicy['permissions'] = {
    canDeletePosts: true,
    canRemovePublishedPosts: false,
    canPurgePosts: false,
    canChangePolicy: false,
}

function publication(state: string) {
    return {
        id: `pub-${state}`,
        channelId: 'chan-1',
        channelName: 'Bluesky',
        state,
        deliveryMode: 'automatic',
        scheduledAt: null,
        publishedAt: null,
        externalUrl: null,
    }
}

describe('trashedPostTitle', () => {
    it('prefers the title, then the excerpt, then the untitled label', () => {
        expect(trashedPostTitle(post(), 'Untitled post')).toBe('Tide tables')
        expect(trashedPostTitle(post({ title: '  ' }), 'Untitled post')).toBe('Opening words')
        expect(trashedPostTitle(post({ title: null, sourceExcerpt: null }), 'Untitled post')).toBe(
            'Untitled post'
        )
    })
})

describe('canRestoreTrashedPost', () => {
    it('needs the delete permission', () => {
        expect(canRestoreTrashedPost(post(), { ...permissions, canDeletePosts: false })).toBe(false)
    })

    it('a published channel also needs the remove-published permission', () => {
        const published = post({ publications: [publication('published')] })
        expect(canRestoreTrashedPost(published, permissions)).toBe(false)
        expect(
            canRestoreTrashedPost(published, { ...permissions, canRemovePublishedPosts: true })
        ).toBe(true)
    })

    it('an unpublished post restores with the delete permission alone', () => {
        expect(
            canRestoreTrashedPost(post({ publications: [publication('draft')] }), permissions)
        ).toBe(true)
    })
})

describe('fillTrashTemplate', () => {
    it('fills every named placeholder and leaves unknown ones alone', () => {
        expect(fillTrashTemplate('Deleted by {name} {date}', { name: 'Ana', date: 'today' })).toBe(
            'Deleted by Ana today'
        )
        expect(fillTrashTemplate('Kept until {date}', {})).toBe('Kept until {date}')
    })
})
