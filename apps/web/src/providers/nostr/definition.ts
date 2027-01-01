import { postLooks } from '@postdot/post-look'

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
    /**
     * The profile carries the 4,000 character limit. Declaring it here too makes
     * the composer count UTF-16 units, the unit the publisher measures before it
     * refuses a note, so a note the counter accepts is a note that can publish.
     */
    textLimit: () => 4_000,
    connectionFields: {
        privateKey: {
            label: m.provider_nostr_private_key,
            help: m.provider_nostr_private_key_help,
        },
        relays: { label: m.provider_nostr_relays_label, help: m.provider_nostr_relays_help },
    },
    loadConnection: () => import('./connection'),
    accountLabel: connection =>
        m.publisher_account({
            provider: 'Nostr',
            account: connection.destination?.name ?? connection.externalAccountId,
        }),
    preview: postLooks.nostr,
} as const satisfies ProviderDefinition
