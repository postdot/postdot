import { expect, it } from 'bun:test'

import { assistantReferenceToken, parseAssistantReferences } from '@postdot/core'

import { assistantDraft } from './assistant-draft'

it('keeps reference identities when editing nearby text and removes them when editing labels', () => {
    const reference = {
        kind: 'post',
        projectId: 'project-1',
        id: 'post-2',
        title: 'Release',
    } as const
    const token = assistantReferenceToken(reference)
    const draft = assistantDraft(`Read ${token} now`)
    expect(draft.text).toBe('Read @Release now')
    expect(draft.edit('Review @Release now.')).toBe('Review @Release now.')
    expect(draft.edit('Read @Release tomorrow')).toBe(`Read ${token} tomorrow`)
    expect(draft.edit('Read @Releases now')).toBe('Read @Releases now')
    expect(draft.edit('Read now')).toBe('Read now')
    expect(parseAssistantReferences(draft.replace(0, 4, 'Find'))).toEqual([reference])
})
