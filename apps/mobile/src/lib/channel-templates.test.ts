import { expect, it } from 'bun:test'

import { ChannelProfileCompiler, createManualChannelProfile } from '@postdot/core'

import { providerLabel } from '../components/brand/provider-brand-marks'
import { creationRules, startersFrom, templateDetail, templateLabel } from './channel-templates'
import { studioMessage, type Say } from './studio-messages'

const say: Say = (key, params = {}) => studioMessage('en', key, params, String)
const manual = createManualChannelProfile()
const mastodon = {
    ...manual,
    id: 'mastodon',
    execution: { kind: 'built_in' as const, contractId: 'mastodon', revision: 'v1' },
}
const { templates, manual: byHand } = startersFrom([
    { id: manual.id, version: 1, profile: manual },
    { id: 'mastodon', version: 1, profile: mastodon },
])

it('offers Postdot’s own templates, then a copy of each platform by its name', () => {
    expect(templates.map(({ id }) => templateLabel(id, say, providerLabel))).toEqual([
        'Custom manual channel',
        'Custom webhook channel',
        'Mastodon',
    ])
    expect(templateDetail('builtin:mastodon', say)).toStartWith('A copy of the platform')
})

it('starts from rules the server takes as they are', () => {
    const compiler = new ChannelProfileCompiler()
    const starters = [...templates.slice(0, 2).map(({ profile }) => profile), byHand!]
    for (const starter of starters) {
        const rules = creationRules(starter)
        expect(rules).not.toHaveProperty('profileHash')
        expect(rules).not.toHaveProperty('schemaHash')
        expect(rules.origin).toBe('custom')
        expect(() =>
            compiler.compile({ ...rules, profileHash: 'x', schemaHash: 'y' } as never)
        ).not.toThrow()
    }
})
