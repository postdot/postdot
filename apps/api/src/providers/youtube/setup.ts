import { youtubePublishingScopes } from '@postdot/youtube'

import type { ProviderSetupDeclaration } from '../setup/types'

export const youtubeSetup = {
    providerId: 'youtube',
    credential: 'application',
    callbackPath: '/api/oauth/youtube/callback',
    scopes: youtubePublishingScopes,
    review: 'none',
    guide: 'youtube',
} as const satisfies ProviderSetupDeclaration
