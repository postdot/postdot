import { INSTAGRAM_OAUTH_PERMISSIONS } from '@postdot/instagram'

import type { ProviderSetupDeclaration } from '../setup/types'

export const instagramSetup = {
    providerId: 'instagram',
    credential: 'application',
    callbackPath: '/api/oauth/instagram/callback',
    scopes: INSTAGRAM_OAUTH_PERMISSIONS,
    review: 'conditional',
    guide: 'instagram',
} as const satisfies ProviderSetupDeclaration
