import { describe, expect, it } from 'bun:test'

import {
    projectArchiveImportedCollections,
    validateProjectArchiveManifest,
    validateProjectArchivePostTagRows,
    validateProjectArchiveTagRows,
} from './project-archive'

const manifest = {
    format: 'postdot-project-archive',
    schemaVersion: 1,
    exportedAt: 1_800_000_000_000,
    generator: 'test',
    project: { id: 'project-1', name: 'Source', timeZone: 'UTC' },
    counts: { posts: 1 },
    media: { assets: 0, bytes: 0, missing: 0 },
    skipped: ['feeds'],
}

describe('project archive contracts', () => {
    it('accepts a well-formed manifest and names only the recreated collections', () => {
        expect(validateProjectArchiveManifest(manifest).ok).toBe(true)
        expect(projectArchiveImportedCollections).toEqual([
            'tags',
            'signatures',
            'posts',
            'postTags',
        ])
    })

    it('refuses a manifest with the wrong shape instead of coercing it', () => {
        expect(validateProjectArchiveManifest({ ...manifest, schemaVersion: 'one' }).ok).toBe(false)
        expect(validateProjectArchiveManifest({ ...manifest, schemaVersion: 0 }).ok).toBe(false)
        expect(validateProjectArchiveManifest({ ...manifest, counts: { posts: -1 } }).ok).toBe(
            false
        )
        expect(validateProjectArchiveManifest(null).ok).toBe(false)
    })

    it('refuses rows the import cannot insert', () => {
        expect(
            validateProjectArchiveTagRows([{ id: 'tag-1', name: 'Launch', state: 'gone' }]).ok
        ).toBe(false)
        expect(validateProjectArchiveTagRows([{ id: 'tag-1', name: 'Launch' }]).ok).toBe(true)
        expect(validateProjectArchivePostTagRows([{ post_id: 'post-1' }]).ok).toBe(false)
        expect(validateProjectArchiveTagRows('not a list').ok).toBe(false)
    })
})
