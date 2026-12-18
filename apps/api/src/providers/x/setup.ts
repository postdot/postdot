import { X_REQUIRED_SCOPES } from '@postdot/x'

import type { ProviderSetupDeclaration } from '../setup/types'

export const xSetup = {
    providerId: 'x',
    probe: {
        mode: 'credentials',
        method: 'POST',
        url: 'https://api.x.com/2/oauth2/token',
        credentials: 'basic',
        grantType: 'client_credentials',
    },
    credential: 'application',
    callbackPath: '/api/oauth/x/callback',
    scopes: X_REQUIRED_SCOPES,
    review: 'none',
    guide: 'x',
} as const satisfies ProviderSetupDeclaration
