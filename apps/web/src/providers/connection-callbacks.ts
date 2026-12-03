import type { PublisherCallbackResult } from '@/lib/publisher-connection-feedback'
import * as m from '@/paraglide/messages.js'

import { FacebookPagePickerDialog } from './facebook/page-picker-dialog'

export interface ProviderSelectionSearch {
    facebook_selection?: string
}

export const clearProviderSelection: ProviderSelectionSearch = { facebook_selection: undefined }

export function parseProviderSelection(search: Record<string, unknown>): ProviderSelectionSearch {
    return {
        facebook_selection:
            typeof search.facebook_selection === 'string' &&
            /^[\x21-\x7e]{32,512}$/.test(search.facebook_selection)
                ? search.facebook_selection
                : undefined,
    }
}

export interface ProviderSelection {
    readonly channelId: string
    readonly selection: string
    readonly providerName: string
    readonly Dialog: typeof FacebookPagePickerDialog
}

export function readProviderSelection(
    search: ProviderSelectionSearch,
    channelId: string | undefined
): ProviderSelection | undefined {
    return search.facebook_selection && channelId
        ? {
              selection: search.facebook_selection,
              channelId,
              providerName: 'Facebook',
              Dialog: FacebookPagePickerDialog,
          }
        : undefined
}

export function providerCallbackCopy(
    result: Extract<
        PublisherCallbackResult,
        | 'channel_mismatch'
        | 'channel_missing'
        | 'channel_ambiguous'
        | 'insufficient_scopes'
        | 'missing_refresh_token'
    >
) {
    switch (result) {
        case 'channel_mismatch':
            return {
                title: m.youtube_channel_mismatch_title(),
                description: m.youtube_channel_mismatch_description(),
            }
        case 'channel_missing':
        case 'channel_ambiguous':
        case 'insufficient_scopes':
        case 'missing_refresh_token':
            return {
                title: m.youtube_connection_incomplete_title(),
                description: m.youtube_connection_incomplete_description(),
            }
    }
}
