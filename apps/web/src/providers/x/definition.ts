import {
    X_MAX_WEIGHTED_POST_LENGTH,
    X_TEXT_COUNTING_ALGORITHM,
    parseXPostText,
} from '@postdot/x/text'

import * as m from '@/paraglide/messages.js'

import type { ProviderDefinition } from '../contract'
import { quoteField, quoteHandle } from '../quote-field'
import { threadField } from '../thread-field'
import { application } from './application'
import Footer from './preview-footer'
import { XWeightedTextCount } from './text-count'

export const xProvider = {
    id: 'x',
    fields: [
        threadField('x', ['post-v2', 'post-v3'], text => {
            const result = parseXPostText(text)
            return {
                count: result.weightedLength,
                limit: X_MAX_WEIGHTED_POST_LENGTH,
                invalid:
                    !text.trim() ||
                    !result.valid ||
                    result.weightedLength === null ||
                    result.weightedLength > X_MAX_WEIGHTED_POST_LENGTH,
            }
        }),
        quoteField('x', ['post-v3']),
    ],
    quote: {
        author: url => quoteHandle(url, /^\/(?!i\/)([A-Za-z0-9_]{1,15})\/status/),
        // X removed quotes from its self-serve API plans; the X application opts in.
        unavailable: (_reason, locale) => m.quote_x_plan_unavailable({}, { locale }),
    },
    name: 'X',
    suggestedName: 'X.com',
    profileLabel: () => m.channel_x_profile(),
    editor: 'plain',
    supportsRemoteRemoval: true,
    application,
    applicationProvider: 'x',
    text: {
        algorithm: X_TEXT_COUNTING_ALGORITHM,
        parse: parseXPostText,
        Count: XWeightedTextCount,
    },
    legacyText: {
        bindingId: 'text',
        maxWeightedLength: X_MAX_WEIGHTED_POST_LENGTH,
        weightedLengthAlgorithm: X_TEXT_COUNTING_ALGORITHM,
    },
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
        layout: 'social',
        accountDriven: true,
        Footer,
        mediaClassName: 'rounded-2xl border border-[#cfd9de] dark:border-[#2f3336]',
    },
} as const satisfies ProviderDefinition
