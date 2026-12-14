import { describe, expect, it } from 'bun:test'

import { ChannelProfileCompiler, adaptSourceContentToProfile } from '@postdot/core'

import {
    lemmyChannelProfile,
    lemmyChannelProfileValidationAdapter,
    readLemmyBodyContent,
    readLemmyTitleContent,
} from './profile'

const compiler = new ChannelProfileCompiler({
    validationAdapters: [lemmyChannelProfileValidationAdapter],
})

describe('Lemmy channel profile', () => {
    it('maps a Postdot headline and body to a publishable post target', () => {
        const target = adaptSourceContentToProfile(
            {
                headline: 'A Postdot post',
                body: { text: '# Hello Lemmy', format: 'markdown' },
                media: [],
            },
            lemmyChannelProfile
        )

        expect(target).toEqual({
            title: 'A Postdot post',
            content: '# Hello Lemmy',
            media: [],
        })
        expect(compiler.compile(lemmyChannelProfile).ok).toBe(true)
    })

    it('flags blank title and body through the validation adapter', () => {
        const compiled = compiler.compile(lemmyChannelProfile)
        expect(compiled.ok).toBe(true)
        if (!compiled.ok) return

        const issues = lemmyChannelProfileValidationAdapter.validate(lemmyChannelProfile, {
            title: '   ',
            content: '',
            media: [],
        })

        expect(issues.map(issue => issue.code)).toEqual(['lemmy.text_blank', 'lemmy.text_blank'])
        expect(issues.map(issue => issue.path)).toEqual(['/title', '/content'])
    })

    it('reads title and body content from a target', () => {
        expect(readLemmyTitleContent({ title: 'Hello' })).toBe('Hello')
        expect(readLemmyTitleContent({ title: '  ' })).toBeNull()
        expect(readLemmyTitleContent({})).toBeNull()
        expect(readLemmyBodyContent({ content: 'Body' })).toBe('Body')
        expect(readLemmyBodyContent({ content: '' })).toBeNull()
    })
})
