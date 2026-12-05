import {
    isLinkedInPostUrn,
    linkedInFollowerReportingPeriod,
    linkedInMemberAccountMetrics,
    linkedInOrganizationAccountMetrics,
    linkedInPostMetrics,
    readLinkedInAnalytics,
} from '@postdot/linkedin'

import type { ProjectModuleOptions } from '../../modules/projects'
import { analyticsHttpFailure, createConnectedAnalytics } from '../connected-analytics'
import { linkedInCommunityManagementEnabled } from './community-management'
import { prepareLinkedInAccessToken } from './credentials'

export const createLinkedInAnalytics = (options: ProjectModuleOptions) =>
    createConnectedAnalytics(options, {
        id: 'linkedin',
        metrics: ({ publication, organization }) =>
            publication
                ? linkedInPostMetrics
                : organization
                  ? linkedInOrganizationAccountMetrics
                  : linkedInMemberAccountMetrics,
        reportingPeriod: (metric, at) =>
            metric === 'organicFollowerGain' || metric === 'paidFollowerGain'
                ? linkedInFollowerReportingPeriod(at)
                : undefined,
        async read({ publisher, projectId, connection, postId, at }) {
            if (
                !(await linkedInCommunityManagementEnabled(
                    publisher,
                    projectId,
                    connection.credentialId
                ))
            )
                return 'disabled'
            const organization = connection.destination?.type === 'organization'
            if (
                !connection.scopes.includes(
                    organization ? 'rw_organization_admin' : 'r_member_postAnalytics'
                )
            )
                return 'not_authorized'
            if (postId && !isLinkedInPostUrn(postId)) return 'not_found'
            const signal = AbortSignal.timeout(10_000)
            const token = await prepareLinkedInAccessToken(
                {
                    credentials: publisher.credentialStore,
                    signal,
                    assertActive: async () => signal.throwIfAborted(),
                },
                { projectId, credentialId: connection.credentialId },
                { oauth: publisher.linkedin, resolveOAuth: publisher.resolveLinkedInOAuth }
            )
            if (token.kind === 'failed') return 'not_authorized'
            const result = await readLinkedInAnalytics({
                organizationId: organization ? connection.destination?.id : undefined,
                postId,
                at,
                token: token.accessToken,
            })
            return result.metrics ?? analyticsHttpFailure(result.status ?? 502)
        },
    })
