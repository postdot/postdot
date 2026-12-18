import { tiktokPublishingScopes } from '@postdot/tiktok'

import type { ProviderSetupDeclaration } from '../setup/types'

export const tiktokSetup = {
    providerId: 'tiktok',
    probe: {
        mode: 'credentials',
        method: 'POST',
        url: 'https://open.tiktokapis.com/v2/oauth/token/',
        credentials: 'body',
        grantType: 'client_credentials',
    },
    credential: 'token',
    callbackPath: null,
    scopes: tiktokPublishingScopes,
    // Public posting follows app review, the creator inbox works before it.
    review: 'conditional',
    guide: 'tiktok',
} as const satisfies ProviderSetupDeclaration
