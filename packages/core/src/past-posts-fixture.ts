import type { ChannelProfileDefinition } from './channel-profile'

/** The least a channel needs to hold a text and its pictures. For tests. */
export const twoFieldProfile: ChannelProfileDefinition = {
    id: 'plain',
    version: 1,
    profileHash: 'sha256:plain',
    schemaHash: 'sha256:plain-schema',
    origin: 'built_in',
    contentSchema: { type: 'object' },
    fieldBindings: [
        { id: 'text', semantic: 'primary_text', path: '/text' },
        {
            id: 'media',
            semantic: 'ordered_media',
            path: '/media',
            item: { assetIdPath: '/assetId', accessibilityTextPath: '/accessibilityText' },
        },
    ],
    capabilities: { revision: 'plain-v1', textFields: [], mediaFields: [], relations: [] },
    execution: { kind: 'manual' },
}
