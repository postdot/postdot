import { describe, expect, test } from 'bun:test'

import { tiktokChannelProfile, tiktokChannelProfileValidationAdapter } from './profile'

describe('tiktokChannelProfile', () => {
    test('declares video and photo posting with TikTok limits', () => {
        expect(tiktokChannelProfile.id).toBe('tiktok')
        expect(tiktokChannelProfile.execution).toEqual({
            kind: 'built_in',
            contractId: 'tiktok',
            revision: 'video-photo-v1',
        })
        const media = tiktokChannelProfile.capabilities.mediaFields[0]!
        expect(media.families).toEqual(['video', 'image'])
        expect(media.maxItems).toBe(35)
        expect(media.mimeTypes).toContain('video/mp4')
        expect(media.mimeTypes).toContain('image/jpeg')
        const schema = tiktokChannelProfile.contentSchema as {
            properties: Record<string, { enum?: string[]; maxLength?: number }>
        }
        expect(schema.properties.privacyLevel?.enum).toEqual([
            'PUBLIC_TO_EVERYONE',
            'MUTUAL_FOLLOW_FRIENDS',
            'FOLLOWER_OF_CREATOR',
            'SELF_ONLY',
        ])
        expect(schema.properties.title?.maxLength).toBe(2200)
        expect(schema.properties.description?.maxLength).toBe(2200)
    })

    test('rejects conflicting brand toggles', () => {
        const issues = tiktokChannelProfileValidationAdapter.validate(tiktokChannelProfile, {
            brandContentToggle: true,
            brandOrganicToggle: true,
        })
        expect(issues).toHaveLength(1)
        expect(issues[0]?.code).toBe('tiktok.brand_toggles_conflict')
    })

    test('accepts a single brand toggle', () => {
        const issues = tiktokChannelProfileValidationAdapter.validate(tiktokChannelProfile, {
            brandContentToggle: true,
        })
        expect(issues).toEqual([])
    })
})
