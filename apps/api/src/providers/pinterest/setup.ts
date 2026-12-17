import { pinterestPublishingScopes } from '@postdot/pinterest'

import type { ProviderSetupDeclaration } from '../setup/types'

export const pinterestSetup = {
    providerId: 'pinterest',
    probe: {
        mode: 'credentials',
        method: 'POST',
        url: 'https://api.pinterest.com/v5/oauth/token',
        credentials: 'basic',
        grantType: 'client_credentials',
    },
    credential: 'token',
    callbackPath: null,
    scopes: pinterestPublishingScopes,
    review: 'none',
    guide: 'pinterest',
} as const satisfies ProviderSetupDeclaration
