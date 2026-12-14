import { describe, expect, it } from 'bun:test'

import type { PickedMediaFile } from './api'
import {
    appendPickedMedia,
    isVideoPickedMedia,
    mediaPermissionDeniedKey,
    pickedMediaFile,
    removePickedMediaAt,
} from './media-attachments'

const photo = (uri: string) => ({ uri, fileName: 'photo.jpg', mimeType: 'image/jpeg' })

describe('appendPickedMedia', () => {
    it('appends photos and videos from one multi-selection in pick order', () => {
        const next = appendPickedMedia(
            [],
            [
                photo('file:///a.jpg'),
                {
                    uri: 'file:///b.mp4',
                    fileName: 'clip.mp4',
                    mimeType: 'video/mp4',
                    type: 'video',
                },
            ],
            123
        )
        expect(next.map(file => file.uri)).toEqual(['file:///a.jpg', 'file:///b.mp4'])
        expect(next[1]).toMatchObject({ mediaType: 'video', fileName: 'clip.mp4' })
    })

    it('drops a uri already attached or repeated in the same selection', () => {
        const existing: readonly PickedMediaFile[] = [
            { uri: 'file:///a.jpg', fileName: 'photo.jpg', mimeType: 'image/jpeg' },
        ]
        const next = appendPickedMedia(existing, [
            photo('file:///a.jpg'),
            photo('file:///b.jpg'),
            photo('file:///b.jpg'),
        ])
        expect(next.map(file => file.uri)).toEqual(['file:///a.jpg', 'file:///b.jpg'])
    })

    it('gives unnamed assets a photo or video fallback name', () => {
        expect(pickedMediaFile({ uri: 'file:///x', type: 'video' }, 42)).toMatchObject({
            fileName: 'video-42.mp4',
            mediaType: 'video',
        })
        expect(pickedMediaFile({ uri: 'file:///y' }, 42)).toMatchObject({
            fileName: 'photo-42.jpg',
            mediaType: 'image',
        })
    })

    it('keeps the reported size so the upload policy can be checked early', () => {
        expect(pickedMediaFile({ ...photo('file:///a.jpg'), fileSize: 2048 })).toMatchObject({
            size: 2048,
        })
    })
})

describe('removePickedMediaAt', () => {
    it('removes only the tapped attachment', () => {
        const current = [photo('file:///a.jpg'), photo('file:///b.jpg'), photo('file:///c.jpg')]
        expect(removePickedMediaAt(current, 1).map(file => file.uri)).toEqual([
            'file:///a.jpg',
            'file:///c.jpg',
        ])
    })

    it('leaves the list untouched for an out of range index', () => {
        const current = [pickedMediaFile(photo('file:///a.jpg'))]
        expect(removePickedMediaAt(current, 5)).toBe(current)
    })
})

describe('isVideoPickedMedia', () => {
    it('reads the picker mediaType, then the mime type, then the extension', () => {
        expect(isVideoPickedMedia({ uri: 'u', fileName: 'a.jpg', mediaType: 'video' })).toBe(true)
        expect(
            isVideoPickedMedia({ uri: 'u', fileName: 'a.jpg', mimeType: 'video/quicktime' })
        ).toBe(true)
        expect(isVideoPickedMedia({ uri: 'u', fileName: 'a.MOV' })).toBe(true)
        expect(isVideoPickedMedia({ uri: 'u', fileName: 'a.jpg', mimeType: 'image/jpeg' })).toBe(
            false
        )
    })
})

describe('mediaPermissionDeniedKey', () => {
    it('points at device settings once the system will not ask again', () => {
        expect(mediaPermissionDeniedKey(true)).toBe('media_permission_denied')
        expect(mediaPermissionDeniedKey(false)).toBe('media_permission_denied_settings')
    })
})
