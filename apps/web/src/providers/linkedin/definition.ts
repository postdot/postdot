import * as m from '@/paraglide/messages.js'

import type { ProviderDefinition } from '../contract'
import { quoteField } from '../quote-field'
import { application } from './application'
import Footer from './preview-footer'
import Glyph from './preview-glyph'

export const linkedinProvider = {
    id: 'linkedin',
    fields: [quoteField('linkedin', ['member-post-v5'])],
    // LinkedIn post links name a feed activity, not a person.
    quote: { author: () => null },
    templateUpgrade: {
        revision: 'member-post-v2',
        presetId: 'linkedin',
        loadLabel: () => m.profile_load_latest_linkedin_template(),
    },
    markerClassName: 'text-primary',
    name: 'LinkedIn',
    suggestedName: 'LinkedIn',
    supportsRemoteRemoval: true,
    supportsRemoteEdit: true,
    profileLabel: () => m.channel_linkedin_profile(),
    editor: 'plain',
    application,
    applicationProvider: 'linkedin',
    Glyph,
    loadConnection: () => import('./connection'),
    accountLabel: connection =>
        connection.destination?.type === 'organization'
            ? m.publisher_page({
                  account: connection.destination.name ?? connection.destination.id,
              })
            : m.publisher_member({
                  account: connection.externalAccountName ?? connection.externalAccountId,
              }),
    preview: {
        layout: 'professional',
        accountDriven: true,
        Footer,
        footerClassName: 'gap-1 px-3 pb-2 pt-2 text-[11px] text-[#5c6066] dark:text-[#b0b7bf]',
    },
} as const satisfies ProviderDefinition
