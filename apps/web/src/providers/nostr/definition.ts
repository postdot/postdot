import * as m from '@/paraglide/messages.js'

import type { ProviderDefinition } from '../contract'

/**
 * Nostr delivers a `kind: 1` text note over relays, so the composer is plain
 * text and the profile's own capability carries the 4,000 character limit.
 */
export const nostrProvider = {
    id: 'nostr',
    name: 'Nostr',
    suggestedName: 'Nostr',
    validationMessages: {
        'nostr.text_blank': () => m.editor_field_nostr_text_blank(),
        'nostr.media_unsupported': () => m.editor_field_nostr_media(),
    },
    profileLabel: () => m.channel_nostr_profile(),
    editor: 'plain',
    loadConnection: () => import('./connection'),
    accountLabel: connection =>
        m.publisher_account({
            provider: 'Nostr',
            account: connection.destination?.name ?? connection.externalAccountId,
        }),
    preview: {
        layout: 'social',
        accountDriven: true,
        mosaic: 'tight',
    },
} as const satisfies ProviderDefinition
