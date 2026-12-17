import { X_REQUIRED_SCOPES } from '@postdot/x'

import type { ProviderSetupDeclaration } from '../setup/types'

export const xSetup = {
    providerId: 'x',
    credential: 'application',
    callbackPath: '/api/oauth/x/callback',
    scopes: X_REQUIRED_SCOPES,
    review: 'none',
    guide: 'x',
} as const satisfies ProviderSetupDeclaration
