import { describe, expect, it } from 'bun:test'

import { agentAutonomyLevels, capabilitiesForAutonomy, summarizeAutonomy } from './agent-autonomy'

describe('agent autonomy', () => {
    it('reads back the level and administration it was made from', () => {
        for (const autonomy of agentAutonomyLevels)
            for (const administration of [false, true])
                expect(
                    summarizeAutonomy(capabilitiesForAutonomy(autonomy, administration) ?? 'all')
                ).toEqual({ autonomy, administration, standard: true })
    })

    it('never adds administration or publishing silently', () => {
        const full = capabilitiesForAutonomy('full', false)!
        for (const right of ['instance:admin', 'api_key:manage', 'project:permanently_delete'])
            expect(full as readonly string[]).not.toContain(right)
        for (const level of ['drafts', 'asks'] as const)
            for (const right of ['publication:dispatch', 'publication:approve'])
                expect(capabilitiesForAutonomy(level, true) as readonly string[]).not.toContain(
                    right
                )
    })

    it('tells the truth about rights chosen one by one', () => {
        expect(summarizeAutonomy(['project:read', 'channel:manage'])).toMatchObject({
            autonomy: 'other',
        })
        expect(summarizeAutonomy(['project:read'])).toMatchObject({ autonomy: 'read' })
        // The keys Studio made before the levels existed.
        expect(summarizeAutonomy(['project:read', 'publication:manage'])).toEqual({
            autonomy: 'asks',
            administration: false,
            standard: false,
        })
        expect(summarizeAutonomy(['publication:draft', 'publication:approve'])).toMatchObject({
            autonomy: 'full',
        })
        expect(summarizeAutonomy(['project:read', 'instance:admin'])).toMatchObject({
            autonomy: 'other',
            administration: true,
        })
    })
})
