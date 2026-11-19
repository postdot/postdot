import { expect, test } from 'bun:test'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'

const ROOT = resolve(import.meta.dir, '..')
const RELEASES_FILE = 'apps/docs/content/docs/(self-hosting)/(deployment)/releases.mdx'

type PinKind = 'tag' | 'digest'

interface PinRule {
    file: string
    kind: PinKind
    pattern: RegExp
}

const IMAGE_TAG = /ghcr\.io\/postdot\/postdot:([^\s`"'\\]+)/g
const IMAGE_DIGEST = /ghcr\.io\/postdot\/postdot@(sha256:[0-9a-f]{64})/g
const WORKFLOW_PREVIOUS_IMAGE =
    /^\s*previous_image:\n(?:\s+(?:description|required|type):.*\n)*\s+default:\s*ghcr\.io\/postdot\/postdot@(sha256:[0-9a-f]{64})\s*$/gm

const RULES: readonly PinRule[] = [
    {
        file: 'compose.env.example',
        kind: 'tag',
        pattern: /^#?\s*POSTDOT_IMAGE=ghcr\.io\/postdot\/postdot:([^\s]+)$/gm,
    },
    {
        file: 'skills/postdot-self-host/assets/compose.env.example',
        kind: 'tag',
        pattern: /^#?\s*POSTDOT_IMAGE=ghcr\.io\/postdot\/postdot:([^\s]+)$/gm,
    },
    {
        file: 'skills/postdot-self-host/scripts/prepare.py',
        kind: 'digest',
        pattern: /^IMAGE = "ghcr\.io\/postdot\/postdot@(sha256:[0-9a-f]{64})"$/gm,
    },
    {
        file: 'scripts/agent-skills-smoke.py',
        kind: 'digest',
        pattern: /^IMAGE = "ghcr\.io\/postdot\/postdot@(sha256:[0-9a-f]{64})"$/gm,
    },
    {
        file: 'scripts/agent-skills.test.ts',
        kind: 'digest',
        pattern: /'POSTDOT_IMAGE=ghcr\.io\/postdot\/postdot@(sha256:[0-9a-f]{64})'/g,
    },
    {
        file: 'skills/postdot-self-host/references/installation.md',
        kind: 'tag',
        pattern: /^# Install Postdot ([^\s]+)$/gm,
    },
    {
        file: 'skills/postdot-self-host/references/installation.md',
        kind: 'tag',
        pattern: IMAGE_TAG,
    },
    {
        file: 'skills/postdot-self-host/references/installation.md',
        kind: 'digest',
        pattern: IMAGE_DIGEST,
    },
    {
        file: 'skills/*/SKILL.md',
        kind: 'tag',
        pattern: /^\s*application-version:\s*["']?([^"'\s]+)["']?\s*$/gm,
    },
    {
        file: 'apps/docs/content/docs/(self-hosting)/(deployment)/installation.mdx',
        kind: 'tag',
        pattern: /The current release is\s+`([^`]+)`/g,
    },
    {
        file: 'apps/docs/content/docs/(self-hosting)/(deployment)/installation.mdx',
        kind: 'tag',
        pattern: IMAGE_TAG,
    },
    {
        file: 'apps/docs/content/docs/(self-hosting)/(deployment)/installation.mdx',
        kind: 'digest',
        pattern: IMAGE_DIGEST,
    },
    {
        file: 'apps/docs/content/docs/(self-hosting)/(deployment)/docker-swarm.mdx',
        kind: 'tag',
        pattern: IMAGE_TAG,
    },
    {
        file: 'apps/docs/content/docs/(self-hosting)/(deployment)/docker-swarm.mdx',
        kind: 'digest',
        pattern: IMAGE_DIGEST,
    },
    {
        file: 'apps/docs/content/docs/(self-hosting)/(deployment)/kubernetes.mdx',
        kind: 'tag',
        pattern: IMAGE_TAG,
    },
    {
        file: 'apps/docs/content/docs/(self-hosting)/(deployment)/kubernetes.mdx',
        kind: 'digest',
        pattern: IMAGE_DIGEST,
    },
    {
        file: 'apps/docs/content/docs/(self-hosting)/(deployment)/reverse-proxy.mdx',
        kind: 'tag',
        pattern: IMAGE_TAG,
    },
    {
        file: 'apps/docs/content/docs/(self-hosting)/(deployment)/reverse-proxy.mdx',
        kind: 'digest',
        pattern: IMAGE_DIGEST,
    },
    {
        file: '.github/workflows/container-release.yml',
        kind: 'digest',
        pattern: WORKFLOW_PREVIOUS_IMAGE,
    },
    {
        file: '.github/workflows/container-candidate.yml',
        kind: 'digest',
        pattern: WORKFLOW_PREVIOUS_IMAGE,
    },
    {
        file: 'scripts/production-container-upgrade.py',
        kind: 'digest',
        pattern: /^PREVIOUS = "ghcr\.io\/postdot\/postdot@(sha256:[0-9a-f]{64})"$/gm,
    },
]

function parseLatestRelease(content: string): { tag: string; digest: string } {
    const heading = /^## (\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)\s*$/m.exec(content)
    if (!heading?.[1]) {
        throw new Error(`${RELEASES_FILE}: could not find the latest release heading`)
    }
    const sectionStart = heading.index + heading[0].length
    const nextHeading = /\n## /.exec(content.slice(sectionStart))
    const section =
        nextHeading === null
            ? content.slice(sectionStart)
            : content.slice(sectionStart, sectionStart + nextHeading.index)
    const digest = /Manifest digest:\s*`(sha256:[0-9a-f]{64})`/.exec(section)
    if (!digest?.[1]) {
        throw new Error(
            `${RELEASES_FILE}: could not find Manifest digest in release section "${heading[1]}"`
        )
    }
    return { tag: heading[1], digest: digest[1] }
}

function resolveRuleFiles(file: string): string[] {
    if (!file.includes('*')) return [file]
    return [...new Bun.Glob(file).scanSync({ cwd: ROOT })].sort()
}

function lineNumberAt(content: string, index: number): number {
    return content.slice(0, index).split('\n').length
}

test('every current release pin matches the latest release in releases.mdx', async () => {
    const latest = parseLatestRelease(await readFile(resolve(ROOT, RELEASES_FILE), 'utf8'))
    const cache = new Map<string, string>()
    const mismatches: string[] = []

    for (const rule of RULES) {
        const expected = latest[rule.kind]
        const files = resolveRuleFiles(rule.file)
        if (files.length === 0) {
            mismatches.push(`${rule.file}: matched no files (expected ${rule.kind} "${expected}")`)
            continue
        }

        for (const file of files) {
            let content = cache.get(file)
            if (content === undefined) {
                content = await readFile(resolve(ROOT, file), 'utf8')
                cache.set(file, content)
            }

            const matcher = new RegExp(rule.pattern.source, rule.pattern.flags)
            const matches = [...content.matchAll(matcher)]
            if (matches.length === 0) {
                mismatches.push(
                    `${file}: no ${rule.kind} pin matched ${rule.pattern} (expected "${expected}")`
                )
                continue
            }

            for (const match of matches) {
                const found = match[1]
                if (found !== expected) {
                    const line = lineNumberAt(content, match.index ?? 0)
                    mismatches.push(
                        `${file}:${line}: found ${rule.kind} "${found ?? ''}", expected "${expected}"`
                    )
                }
            }
        }
    }

    expect(mismatches).toEqual([])
})
