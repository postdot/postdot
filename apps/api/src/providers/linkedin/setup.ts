import {
    LINKEDIN_MEMBER_REQUIRED_SCOPES,
    LINKEDIN_ORGANIZATION_REQUIRED_SCOPES,
} from '@postdot/linkedin'

import type { ProviderSetupDeclaration } from '../setup/types'

const memberScopes = new Set<string>(LINKEDIN_MEMBER_REQUIRED_SCOPES)

export const linkedinSetup = {
    providerId: 'linkedin',
    probe: {
        mode: 'credentials',
        method: 'POST',
        url: 'https://www.linkedin.com/oauth/v2/accessToken',
        credentials: 'body',
        grantType: 'client_credentials',
    },
    credential: 'application',
    callbackPath: '/api/oauth/linkedin/callback',
    // A member profile asks for the member scopes, an organization page adds
    // the organization pair on top.
    scopes: [
        ...LINKEDIN_MEMBER_REQUIRED_SCOPES,
        ...LINKEDIN_ORGANIZATION_REQUIRED_SCOPES.filter(scope => !memberScopes.has(scope)),
    ],
    review: 'required',
    approvalSetting: 'community_management',
    guide: 'linkedin',
} as const satisfies ProviderSetupDeclaration
