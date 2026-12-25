import { describe, expect, it } from 'bun:test'

import { createMobileClient } from './api'
import { budgetText, readInstallation, setLabsFeature, typedBudget } from './installation'

function server(answers: Readonly<Record<string, { status?: number; body: unknown }>>) {
    const sent: unknown[] = []
    const client = createMobileClient(
        'https://postdot.test',
        { kind: 'apiKey', token: 'key' },
        async (input, init) => {
            const path = new URL(String(input)).pathname.replace('/api/settings/', '')
            if (init?.method === 'PUT') sent.push([path, JSON.parse(String(init.body))])
            const { status = 200, body } = answers[path] ?? { body: {} }
            return new Response(JSON.stringify(body), {
                status,
                headers: { 'content-type': 'application/json' },
            })
        }
    )
    return { client, sent }
}

const answers = {
    updates: { body: { checkForUpdates: true } },
    'usage-telemetry': {
        body: { savedEnabled: true, doNotTrack: false, endpointConfigured: true },
    },
    trash: { body: { postRetentionDays: 30 } },
    feeds: { body: { enabled: false } },
    media: { status: 503, body: { error: { code: 'media_unavailable', message: 'No' } } },
    gif: { body: { enabled: false, provider: 'klipy', hasApiKey: false } },
    labs: { body: { features: [{ id: 'assistant-browser', enabled: false }] } },
}

describe('the settings of an installation', () => {
    it('are read, but for what this server is not set up for', async () => {
        const { client } = server(answers)
        expect(await readInstallation(client)).toMatchObject({
            media: null,
            postRetentionDays: 30,
            gif: { provider: 'klipy' },
            browserAccess: 'editors',
        })
    })

    it('say so when somebody may not read them', async () => {
        const refused = { status: 403, body: { error: { code: 'forbidden', message: 'No' } } }
        const { client } = server({ ...answers, trash: refused })
        await expect(readInstallation(client)).rejects.toMatchObject({ status: 403 })
    })

    it('change one experiment without a word about the others', async () => {
        const { client, sent } = server(answers)
        await setLabsFeature(client, 'assistant-browser', true)
        expect(sent).toEqual([['labs', { features: [{ id: 'assistant-browser', enabled: true }] }]])
    })
})

it('reads a budget as it is typed', () => {
    expect(typedBudget(' 1,5 ')).toBe(1_500_000_000)
    expect(typedBudget('')).toBeNull()
    for (const typed of ['0', '-2', 'ten']) expect(typedBudget(typed)).toBeUndefined()
    expect(budgetText(1_500_000_000)).toBe('1.5')
    expect(budgetText(null)).toBe('')
})
