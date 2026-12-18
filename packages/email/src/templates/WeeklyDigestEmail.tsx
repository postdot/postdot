import { Button } from '@react-email/button'
import { Text } from '@react-email/text'
import * as React from 'react'
import type { CSSProperties } from 'react'

import { emailSansFontFamily, emailStyles } from '../styles'
import { PostdotEmailLayout } from './PostdotEmailLayout'

export interface PostdotWeeklyDigestSection {
    readonly title: string
    readonly lines: readonly string[]
}

export interface PostdotWeeklyDigestEmailInput {
    readonly email: string
    readonly heading: string
    /** The week the digest covers, already written in the reader's own calendar. */
    readonly range: string
    /** The single line a quiet week carries, instead of a column of zeros. */
    readonly empty: string | null
    readonly sections: readonly PostdotWeeklyDigestSection[]
    readonly action: string
    readonly actionURL: string
    readonly footer: string
    readonly lang: string
    readonly dir: 'ltr' | 'rtl'
}

/**
 * The digest is a list of facts, not code: it runs in the system sans stack, so a column of counts
 * never reads as fixed-width output. An Arabic or Persian digest swaps in a stack that carries its
 * script, because a bare Arial has no Arabic to give.
 */
function digestStyles(lang: string) {
    const fontFamily = emailSansFontFamily(lang)
    return {
        sectionTitle: {
            ...emailStyles.text,
            fontFamily,
            fontWeight: 600,
            margin: '22px 0 6px',
        } satisfies CSSProperties,
        line: {
            ...emailStyles.text,
            fontFamily,
            margin: '0 0 6px',
        } satisfies CSSProperties,
        range: {
            ...emailStyles.mutedText,
            fontFamily,
            margin: '0 0 4px',
        } satisfies CSSProperties,
        bodyText: { ...emailStyles.text, fontFamily } satisfies CSSProperties,
        footerText: { ...emailStyles.notice, fontFamily } satisfies CSSProperties,
        button: { ...emailStyles.button, fontFamily } satisfies CSSProperties,
    } as const
}

export function WeeklyDigestEmail({
    heading,
    range: weekRange,
    empty,
    sections,
    action,
    actionURL,
    footer,
    lang,
    dir,
}: PostdotWeeklyDigestEmailInput) {
    const { sectionTitle, line, range, bodyText, footerText, button } = digestStyles(lang)
    return (
        <PostdotEmailLayout preview={heading} title={heading} lang={lang} dir={dir}>
            <Text style={range}>{weekRange}</Text>
            {empty === null ? null : <Text style={bodyText}>{empty}</Text>}
            {sections.map(section => (
                <React.Fragment key={section.title}>
                    <Text style={sectionTitle}>{section.title}</Text>
                    {section.lines.map(item => (
                        <Text key={item} style={line}>
                            {item}
                        </Text>
                    ))}
                </React.Fragment>
            ))}
            <Text style={emailStyles.action}>
                <Button href={actionURL} style={button}>
                    {action}
                </Button>
            </Text>
            <Text style={footerText}>{footer}</Text>
        </PostdotEmailLayout>
    )
}

/** The template preview used by the email development surface. */
export default function WeeklyDigestEmailPreview() {
    return (
        <WeeklyDigestEmail
            email="avery.morgan@example.test"
            heading="Field notes — weekly digest"
            range="14 Dec – 20 Dec"
            empty={null}
            sections={[
                { title: 'Published', lines: ['4 posts', 'Mastodon: 3', 'LinkedIn: 1'] },
                { title: 'Waiting for you', lines: ['1 failed', '1 to publish by hand'] },
                { title: 'Next week', lines: ['3 scheduled', '1 to confirm'] },
                {
                    title: 'Best posts',
                    lines: [
                        'Field notes, week 50 — 42 likes',
                        'A short note on quiet launches — 18 likes',
                    ],
                },
            ]}
            action="Open Performance"
            actionURL="https://app.example.test/dashboard/projects/one/performance"
            footer="You turned on the weekly digest for this project. Change the day, the hour or the channels in notification settings."
            lang="en"
            dir="ltr"
        />
    )
}
