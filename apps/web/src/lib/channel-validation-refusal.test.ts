import { expect, test } from 'bun:test'

import { validateTargetContent } from '@postdot/core'
import { mediumChannelProfile } from '@postdot/medium'

import type { PublicationEditorState } from '@/lib/api'

import { channelValidationRefusal } from './channel-validation-refusal'

test('a new version without its title says so, and never blames the rules of the channel', () => {
    const content = { content_markdown: 'Bread is back.', media: [] }
    const { issues } = validateTargetContent(mediumChannelProfile, content)
    const editor = {
        channel: { name: 'Field Notes' },
        profile: { profile: mediumChannelProfile },
        draft: { content, validationIssues: issues },
    } as unknown as PublicationEditorState
    expect(channelValidationRefusal(editor, 'en')).toBe('Enter Title.')
    const compatible = { ...editor, draft: { ...editor.draft, validationIssues: [] } }
    expect(channelValidationRefusal(compatible as PublicationEditorState, 'en')).toBeNull()
})
