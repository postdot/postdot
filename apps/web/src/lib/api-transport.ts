import { createPostdotClient, type PostdotClient } from '@postdot/client'

import { lazyClient } from './lazy-client'

// The error types live in `./api-error`, which never imports the Eden client: anonymous
// pages share the same `ApiError` without paying for the authenticated transport.
export { ApiError, errorFrom, unwrap, unwrapEmpty } from './api-error'
export type { ProfileDefinitionIssue } from './api-error'

export const client: PostdotClient = lazyClient(() => createPostdotClient(window.location.origin))
