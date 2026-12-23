import { describe, expect, it } from 'bun:test'

import type { MediaReference } from './api'
import {
    appendLibraryAttachments,
    appendLibraryPage,
    canAttachLibraryItem,
    isLibraryImage,
    libraryAttachmentIds,
    libraryMediaItem,
    removeLibraryAttachment,
} from './media-library'

function reference(
    overrides: {
        readonly id?: string
        readonly fileName?: string
        readonly state?: MediaReference['asset']['state']
        readonly family?: 'image' | 'video' | 'audio' | 'document' | null
        readonly width?: number | null
        readonly height?: number | null
    } = {}
): MediaReference {
    const representation = {
        id: 'rep-1',
        projectId: 'project-1',
        assetId: overrides.id ?? 'asset-1',
        kind: 'original',
        state: 'ready',
        declaredContentType: 'image/jpeg',
        detectedContentType: 'image/jpeg',
        detectedFormat: 'jpeg',
        family: overrides.family === undefined ? 'image' : overrides.family,
        byteSize: 2048,
        sha256: null,
        width: overrides.width === undefined ? 1920 : overrides.width,
        height: overrides.height === undefined ? 1080 : overrides.height,
        durationMs: null,
        pageCount: null,
        isAnimated: null,
        detectedContentType: 'image/jpeg',
        processorId: null,
        processorVersion: null,
        recipeJson: null,
        failureCode: null,
        failureMessage: null,
        createdAt: 0,
        updatedAt: 0,
    }
    return {
        asset: {
            id: overrides.id ?? 'asset-1',
            projectId: 'project-1',
            originalFilename: overrides.fileName ?? 'shore.jpg',
            defaultAccessibilityText: null,
            state: overrides.state ?? 'ready',
            archivedAt: null,
            deletionRequestedAt: null,
            deletedAt: null,
            failureCode: null,
            failureMessage: null,
            editorState: null,
            createdByActorId: 'user-1',
            createdAt: 0,
            updatedAt: 0,
        },
        representations: [representation],
    } as MediaReference
}

describe('media library shaping', () => {
    it('describes a cell from the original representation', () => {
        const item = libraryMediaItem(reference())
        expect(item).toMatchObject({
            assetId: 'asset-1',
            fileName: 'shore.jpg',
            family: 'image',
            width: 1920,
            height: 1080,
        })
        expect(isLibraryImage(item)).toBe(true)
        expect(isLibraryImage(libraryMediaItem(reference({ family: 'video' })))).toBe(false)
    })

    it('only attaches ready assets', () => {
        expect(canAttachLibraryItem(libraryMediaItem(reference()))).toBe(true)
        expect(canAttachLibraryItem(libraryMediaItem(reference({ state: 'inspecting' })))).toBe(
            false
        )
    })

    it('appends a page without repeating an asset', () => {
        const first = [libraryMediaItem(reference())]
        const merged = appendLibraryPage(first, [
            reference(),
            reference({ id: 'asset-2', fileName: 'clip.mp4', family: 'video' }),
        ])
        expect(merged.map(item => item.assetId)).toEqual(['asset-1', 'asset-2'])
    })

    it('attaches in pick order, once each, and removes by id', () => {
        const current = appendLibraryAttachments(
            [],
            [
                { assetId: 'a', fileName: 'a.jpg' },
                { assetId: 'b', fileName: 'b.jpg' },
                { assetId: 'a', fileName: 'a.jpg' },
            ]
        )
        expect(libraryAttachmentIds(current)).toEqual(['a', 'b'])
        expect(libraryAttachmentIds(removeLibraryAttachment(current, 'a'))).toEqual(['b'])
        expect(removeLibraryAttachment(current, 'missing')).toEqual(current)
    })
})
