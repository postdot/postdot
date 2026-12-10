import type { UpdateNoticeDismissalsStore } from '@postdot/db'
import { Type } from 'typebox'

import { errorResponse } from '../projects/models'
import type { AuthenticatedElysia } from '../projects/types'

const updateNoticeVersion = Type.String({
    pattern: '^[0-9]+\\.[0-9]+\\.[0-9]+$',
    minLength: 5,
    maxLength: 40,
    description: 'A released version such as 0.5.1. Prereleases and edge builds are ignored.',
})

export const updateNoticeSchema = Type.Object({
    dismissedVersions: Type.Array(updateNoticeVersion),
})

export const updateNoticeDismissInputSchema = Type.Object({
    dismissedVersion: updateNoticeVersion,
})

/**
 * Dismissals belong to the person reading Studio, never to the installation: one administrator
 * hiding a release does not hide it from the others.
 */
export function registerUpdateNoticeRoutes<const Routes extends Record<string, unknown>>(
    app: AuthenticatedElysia<Routes>,
    updateNotice: UpdateNoticeDismissalsStore
) {
    return app
        .get(
            '/api/update-notice',
            {
                auth: true,
                response: {
                    200: updateNoticeSchema,
                    401: errorResponse,
                },
                detail: {
                    operationId: 'getUpdateNoticeDismissals',
                    summary: 'List the release notices this person dismissed',
                    tags: ['Access'],
                },
            },
            async ({ user }) => ({
                dismissedVersions: [...(await updateNotice.list(user.id))],
            })
        )
        .put(
            '/api/update-notice',
            {
                auth: true,
                body: updateNoticeDismissInputSchema,
                response: {
                    200: updateNoticeSchema,
                    401: errorResponse,
                    422: errorResponse,
                },
                detail: {
                    operationId: 'dismissUpdateNotice',
                    summary: 'Hide one release notice for this person',
                    tags: ['Access'],
                },
            },
            async ({ user, body, status }) => {
                try {
                    return {
                        dismissedVersions: [
                            ...(await updateNotice.dismiss(user.id, body.dismissedVersion)),
                        ],
                    }
                } catch (error) {
                    if (!(error instanceof RangeError)) throw error
                    return status(422, {
                        error: { code: 'invalid_input', message: 'That is not a release version.' },
                    })
                }
            }
        )
}
