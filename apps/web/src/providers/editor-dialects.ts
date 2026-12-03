import type { EditorProfile } from '@/lib/editor-experiment/configuration'
import * as m from '@/paraglide/messages.js'

import { discordEditorDialect } from './discord/editor-dialect'
const providerEditorDialects = { discord: discordEditorDialect } as const
export type ProviderEditorProfile = keyof typeof providerEditorDialects
export function providerEditorDialect(profile: string) {
    return Object.entries(providerEditorDialects).find(([id]) => id === profile)?.[1]
}

export const editorDemoProfiles: EditorProfile[] = ['plain', 'discord', 'article']
export const editorDemoSamples: Record<EditorProfile, string> = {
    plain: 'Hello 👋\n\n**This stays literal.**\nhttps://example.com\n',
    discord: '**Hello** 👋\n\n__Underline__ and ||spoiler||',
    article: '## Hello 👋\n\n- First\n- Second\n\n> A quotation\n\n```js\nconst answer = 42\n```',
}

export function editorDemoProfileName(profile: EditorProfile) {
    return profile === 'plain' ? m.editor_lab_plain() : profile === 'discord' ? 'Discord' : 'DEV.to'
}
