import { expect, mock, test } from 'bun:test'

import type { ProviderRemovalTarget, RemovalExecutionContext } from '../removal-contract'
import { telegramRemoval } from './removal'

const target: ProviderRemovalTarget = {
    projectId: 'project',
    publicationId: 'publication',
    channelId: 'channel',
    connectionId: 'connection',
    credentialId: 'credential',
    externalAccountId: '123',
    destinationId: '-100456',
    destinationType: 'channel',
    endpointUrl: null,
    scopes: [],
    externalUrl: null,
    items: [{ externalId: '-100456:7,8,9' }],
    publishedAt: 1_000,
}

function context(now: number, fetcher: NonNullable<RemovalExecutionContext['fetcher']>) {
    const resolvePublisherCredentialSecrets = mock(async () => ({ accessToken: '123:test_token' }))
    const onEffectStart = mock(async () => true)
    return {
        publisher: {
            credentialStore: { resolvePublisherCredentialSecrets },
        } as unknown as RemovalExecutionContext['publisher'],
        signal: new AbortController().signal,
        now,
        stillEligible: async () => true,
        onEffectStart,
        fetcher,
        resolvePublisherCredentialSecrets,
    }
}

test('refuses deletion at 48 hours before looking up credentials or starting an effect', async () => {
    const fetcher = mock(async () => Response.json({ ok: true, result: true }))
    const execution = context(1_000 + 48 * 60 * 60 * 1000, fetcher)
    expect(await telegramRemoval.removePublication(target, execution)).toMatchObject({
        type: 'permanent_failure',
        code: 'removal_window_expired',
    })
    expect(execution.resolvePublisherCredentialSecrets).not.toHaveBeenCalled()
    expect(execution.onEffectStart).not.toHaveBeenCalled()
    expect(fetcher).not.toHaveBeenCalled()
})

test('deletes every recorded album message, including after a partially completed attempt', async () => {
    const ids: number[] = []
    const execution = context(2_000, async (_url, init) => {
        const payload = JSON.parse(String(init?.body))
        expect(payload.chat_id).toBe('-100456')
        ids.push(payload.message_id)
        return payload.message_id === 7
            ? Response.json(
                  { ok: false, error_code: 400, description: 'message to delete not found' },
                  { status: 400 }
              )
            : Response.json({ ok: true, result: true })
    })
    expect(await telegramRemoval.removePublication(target, execution)).toEqual({ type: 'removed' })
    expect(ids).toEqual([7, 8, 9])
    expect(execution.onEffectStart).toHaveBeenCalledTimes(1)
})

test('refuses a receipt from a different channel', async () => {
    const fetcher = mock(async () => Response.json({ ok: true, result: true }))
    const execution = context(2_000, fetcher)
    expect(
        await telegramRemoval.removePublication({ ...target, destinationId: '-100999' }, execution)
    ).toMatchObject({
        type: 'permanent_failure',
        code: 'invalid_request',
    })
    expect(execution.onEffectStart).not.toHaveBeenCalled()
    expect(fetcher).not.toHaveBeenCalled()
})
