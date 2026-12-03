import { describe, expect, test } from 'bun:test'

import {
    findProviderViolations,
    scanProviderNeutrality,
} from '../../../scripts/provider-neutrality'

// Existing manual-outcome validation copy.
const allowedMatches = new Map([
    [
        'manual-store/publication-outcome-store.ts',
        [/Enter a valid provider message identifier and, for Bluesky, its CID/],
    ],
])

describe('ADR-091 provider neutrality in packages/db/src', () => {
    test('shared database modules do not import or name specific built-in providers', () => {
        expect(
            scanProviderNeutrality(
                import.meta.dir,
                path => path.split('/').at(-1) === '__tests__',
                allowedMatches
            )
        ).toEqual([])
    })

    test('the guard flags provider identifiers, tables, branches and imports', () => {
        const violations = [
            "import { profile } from '@postdot/youtube'",
            'const hasYouTubeCheckpoint = true',
            "sql.statement('select 1 from youtube_upload_checkpoints')",
            "if (provider === 'mastodon') return;",
            "const url = 'https://bsky.app'",
            "const link = 'https://www.linkedin.com/feed'",
            "import { parseXPostText } from '@postdot/x/text'",
            "import('../../providers/x/definition')",
            "const link = 'https://api.x.com/2/users/me'",
            "const link = 'https://twitter.com/example'",
            'const xCallbackUri = callback',
            'setXCallbackUri(callback)',
            "if (execution.contractId === 'x') return;",
            "if (publisher.kind === 'x') {}",
            'if (channel.profileId == "x") {}',
            "if ('x' !== target.providerId) {}",
            "switch (provider) { case 'x': break }",
            'const url = "https://example.test/a//x.com"',
        ]
        for (const sample of violations)
            expect(findProviderViolations('sample.ts', sample)).toHaveLength(1)

        const neutral = [
            "const tools = 'devtools'",
            "const axis = 'x'",
            "if (axis === 'x') {}",
            'const offset = point.x === 0 ? 1 : 2',
            "if (grid === 'x') {}",
            'const indexProvider = list[index]',
            "const example = 'https://example.test' // bluesky",
            'const coordinate = point.x /* https://twitter.com */',
            'const value = <div>{/* Mastodon */}x</div>',
        ]
        for (const sample of neutral)
            expect(findProviderViolations('sample.tsx', sample)).toEqual([])
    })
})
