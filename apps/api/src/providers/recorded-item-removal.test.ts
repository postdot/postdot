import { expect, mock, test } from 'bun:test'

import { createRecordedItemRemoval } from './recorded-item-removal'
import type { ProviderRemovalTarget, RemovalExecutionContext } from './removal-contract'

const target: ProviderRemovalTarget = {
    projectId: 'project',
    publicationId: 'publication',
    channelId: 'channel',
    connectionId: 'connection',
    credentialId: 'credential',
    externalAccountId: 'account-1',
    destinationId: 'dest-1',
    destinationType: 'channel',
    endpointUrl: null,
    scopes: [],
    externalUrl: null,
    items: [{ externalId: 'item-1' }],
    publishedAt: 1_000,
}

function makeContext(overrides: Partial<RemovalExecutionContext> = {}): RemovalExecutionContext {
    return {
        publisher: {
            credentialStore: {
                resolvePublisherCredentialSecrets: mock(async () => ({ accessToken: 'token' })),
                markPublisherCredentialReconnectRequired: mock(async () => undefined),
            },
        } as unknown as RemovalExecutionContext['publisher'],
        signal: new AbortController().signal,
        now: 2_000,
        stillEligible: async () => true,
        onEffectStart: async () => true,
        ...overrides,
    }
}

test('returns provider_timeout instead of reconnect_required when token preparation aborts', async () => {
    const controller = new AbortController()
    const removal = createRecordedItemRemoval({
        id: 'test-provider',
        parseItem: (_target, id) => id,
        prepareToken: async () => {
            controller.abort(new DOMException('Timeout', 'TimeoutError'))
            return null
        },
        removeItem: async () => ({ type: 'removed' }),
    })

    const outcome = await removal.removePublication(
        target,
        makeContext({ signal: controller.signal })
    )
    expect(outcome).toMatchObject({
        type: 'ambiguous',
        code: 'provider_timeout',
    })
})

test('returns invalid_request instead of reconnect_required when claim expires during token preparation', async () => {
    const removal = createRecordedItemRemoval({
        id: 'test-provider',
        parseItem: (_target, id) => id,
        prepareToken: async () => null,
        removeItem: async () => ({ type: 'removed' }),
    })

    const outcome = await removal.removePublication(
        target,
        makeContext({ stillEligible: async () => false })
    )
    expect(outcome).toMatchObject({
        type: 'permanent_failure',
        code: 'invalid_request',
    })
})
