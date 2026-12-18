import { FACEBOOK_OAUTH_PERMISSIONS } from '@postdot/facebook'

import type { ProviderSetupDeclaration } from '../setup/types'

export const facebookSetup = {
    providerId: 'facebook',
    probe: {
        mode: 'credentials',
        method: 'GET',
        url: 'https://graph.facebook.com/oauth/access_token',
        credentials: 'body',
        grantType: 'client_credentials',
    },
    credential: 'application',
    callbackPath: '/api/oauth/facebook/callback',
    scopes: FACEBOOK_OAUTH_PERMISSIONS,
    review: 'conditional',
    guide: 'setup-effort',
} as const satisfies ProviderSetupDeclaration
