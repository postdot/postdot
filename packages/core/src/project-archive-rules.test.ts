import { expect, test } from 'bun:test'

import {
    canDownloadProjectArchive,
    canImportProjectArchive,
    projectArchiveImportErrorKind,
    projectArchiveImportLimitBytes,
    projectArchiveImportSummary,
    projectArchiveSkippedSummary,
    validateProjectArchiveFile,
} from './project-archive-rules'

test('only project owners and editors may download an archive', () => {
    expect(canDownloadProjectArchive('owner')).toBe(true)
    expect(canDownloadProjectArchive('editor')).toBe(true)
    expect(canDownloadProjectArchive('viewer')).toBe(false)
    expect(canDownloadProjectArchive(null)).toBe(false)
    expect(canDownloadProjectArchive(undefined)).toBe(false)
})

test('only workspace owners and administrators may import an archive', () => {
    expect(canImportProjectArchive('owner')).toBe(true)
    expect(canImportProjectArchive('admin')).toBe(true)
    expect(canImportProjectArchive('editor')).toBe(false)
    expect(canImportProjectArchive('member')).toBe(false)
    expect(canImportProjectArchive(null)).toBe(false)
})

test('the import limit is the server binary-upload ceiling', () => {
    // The one ceiling the API enforces for a binary application/zip import.
    expect(projectArchiveImportLimitBytes).toBe(134_217_728)
    expect(validateProjectArchiveFile({ size: projectArchiveImportLimitBytes })).toBeNull()
    expect(validateProjectArchiveFile({ size: projectArchiveImportLimitBytes + 1 })).toBe(
        'too_large'
    )
    expect(validateProjectArchiveFile({ size: 0 })).toBeNull()
})

test('import refusals map to the plain-language case each one belongs to', () => {
    const kind = (code: string, message = '') =>
        projectArchiveImportErrorKind(Object.assign(new Error(message), { code }))
    expect(kind('payload_too_large')).toBe('too_large')
    expect(kind('unsupported_archive_version')).toBe('newer_version')
    expect(kind('invalid_archive')).toBe('damaged')
    expect(kind('empty_archive')).toBe('empty')
    expect(kind('forbidden')).toBe('forbidden')
    expect(kind('no_workspace')).toBe('forbidden')
    expect(kind('not_a_postdot_archive', 'The archive was not written by Postdot')).toBe(
        'not_archive'
    )
    expect(
        kind('not_a_postdot_archive', 'The archive has more entries than this installation accepts')
    ).toBe('too_many_files')
    expect(kind('internal_error')).toBe('failed')
    expect(projectArchiveImportErrorKind(new Error('boom'))).toBe('failed')
    expect(projectArchiveImportErrorKind(null)).toBe('failed')
})

test('import counts read back as posts, tags and signatures', () => {
    expect(projectArchiveImportSummary({ posts: 3, tags: 2, signatures: 1 })).toEqual({
        posts: 3,
        tags: 2,
        signatures: 1,
    })
    expect(projectArchiveImportSummary({ posts: 5 })).toEqual({
        posts: 5,
        tags: 0,
        signatures: 0,
    })
    expect(projectArchiveImportSummary({})).toEqual({ posts: 0, tags: 0, signatures: 0 })
})

test('skipped collections group into the words a person uses', () => {
    expect(
        projectArchiveSkippedSummary([
            'channels',
            'publications',
            'publicationComments',
            'mediaAssets',
            'feeds',
            'feedItems',
            'sources',
        ])
    ).toEqual({
        channels: true,
        comments: true,
        media: true,
        feeds: true,
        sources: true,
        sourcesPrivate: false,
        guidelines: false,
    })
    expect(projectArchiveSkippedSummary(['publicationTargets'])).toEqual({
        channels: true,
        comments: false,
        media: false,
        feeds: false,
        sources: false,
        sourcesPrivate: false,
        guidelines: false,
    })
    expect(projectArchiveSkippedSummary(['analytics', 'cadences', 'categories'])).toEqual({
        channels: false,
        comments: false,
        media: false,
        feeds: false,
        sources: false,
        sourcesPrivate: false,
        guidelines: false,
    })
    expect(projectArchiveSkippedSummary([])).toEqual({
        channels: false,
        comments: false,
        media: false,
        feeds: false,
        sources: false,
        sourcesPrivate: false,
        guidelines: false,
    })
    expect(projectArchiveSkippedSummary(['sourcesPrivate'])).toEqual({
        channels: false,
        comments: false,
        media: false,
        feeds: false,
        sources: false,
        sourcesPrivate: true,
        guidelines: false,
    })
    expect(projectArchiveSkippedSummary(['guidelines'])).toEqual({
        channels: false,
        comments: false,
        media: false,
        feeds: false,
        sources: false,
        sourcesPrivate: false,
        guidelines: true,
    })
})
