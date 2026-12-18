import { youtubePublishingScopes } from '@postdot/youtube'

import type { ProviderSetupDeclaration } from '../setup/types'

export const youtubeSetup = {
    providerId: 'youtube',
    // Google has no client-only grant for this scope set, so the test proves
    // that this installation reaches the sign-in host.
    probe: {
        mode: 'reachability',
        method: 'GET',
        url: 'https://accounts.google.com/.well-known/openid-configuration',
        credentials: 'none',
        grantType: null,
    },
    credential: 'application',
    callbackPath: '/api/oauth/youtube/callback',
    scopes: youtubePublishingScopes,
    review: 'none',
    guide: 'youtube',
} as const satisfies ProviderSetupDeclaration
