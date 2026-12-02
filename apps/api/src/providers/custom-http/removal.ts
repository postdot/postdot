import type { DeclarativeHttpExecutionContract } from '@postdot/core'
import type { CustomHttpTransport } from '@postdot/custom-http'

import type { ProviderRemoval } from '../removal-contract'

export function createCustomHttpRemoval(
    execution: DeclarativeHttpExecutionContract,
    transport: CustomHttpTransport
): ProviderRemoval {
    return {
        id: 'custom_http',
        supportsRemoteRemoval: true,
        acceptsPublicationId: execution.retraction === true,

        async removePublication(target, context) {
            if (!target.endpointUrl || !target.authentication) {
                return {
                    type: 'permanent_failure',
                    code: 'invalid_request',
                    errorMessage: 'The Custom HTTP connection is incomplete',
                }
            }

            const credentials = context.publisher.credentialStore
            const secrets = await credentials.resolvePublisherCredentialSecrets(
                target.projectId,
                target.credentialId
            )
            if (!secrets) {
                return {
                    type: 'permanent_failure',
                    code: 'reconnect_required',
                    errorMessage: 'Reconnect the Custom HTTP channel before retracting this post',
                }
            }

            const outcome = await transport.retract({
                execution,
                connection: {
                    endpointUrl: target.endpointUrl,
                    authentication: target.authentication,
                    secret: secrets.accessToken,
                },
                projectId: target.projectId,
                publicationId: target.publicationId,
                channelId: target.channelId,
                externalAccountId: target.externalAccountId,
                externalId: target.items[0]?.externalId ?? null,
                signal: context.signal,
                onEffectStart: context.onEffectStart,
            })
            if (
                outcome.type === 'permanent_failure' &&
                outcome.code === 'authentication_required'
            ) {
                await credentials.markPublisherCredentialReconnectRequired(
                    target.projectId,
                    target.credentialId
                )
            }
            return outcome
        },
    }
}
