import { expect, test } from 'bun:test'

import { assistantActionLabels } from './assistant-action-labels'

// Read at run time: Studio's types must not pull in the server's.
const load = (path: string) => import(`../../../${path}`)

test('every tool of the Assistant has words, in Studio and on the phone', async () => {
    const { assistantAllTools } = (await load('api/src/modules/assistant/assistant-tools.ts')) as {
        readonly assistantAllTools: readonly { readonly name: string }[]
    }
    const { assistantBrowserTools } = (await load('api/src/modules/assistant/browser.ts')) as {
        readonly assistantBrowserTools: readonly (readonly [string, ...unknown[]])[]
    }
    const { actionName } = (await load('mobile/src/lib/assistant-actions.ts')) as {
        readonly actionName: (tool: string, say: (key: string) => string) => string
    }
    const tools = [
        ...assistantAllTools.map(tool => tool.name),
        ...assistantBrowserTools.map(([action]) => `browser_${action}`),
    ]
    expect(tools.length).toBeGreaterThan(60)
    expect(tools.filter(name => assistantActionLabels[name] === undefined)).toEqual([])
    // Without words of its own, a tool comes back under the name the model uses.
    expect(tools.filter(name => actionName(name, () => 'words') === name)).toEqual([])
})
