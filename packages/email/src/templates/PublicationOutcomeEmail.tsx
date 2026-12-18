import { Button } from '@react-email/button'
import { Text } from '@react-email/text'
import * as React from 'react'

import { emailSansFontFamily, emailStyles } from '../styles'
import { PostdotEmailLayout } from './PostdotEmailLayout'

/**
 * A run of the body: the reader's own sentence, or the user's own words inside it. A post
 * title or a reviewer's name is isolated so mixed scripts order correctly in a mail client.
 */
export interface EmailBodySegment {
    readonly text: string
    readonly isolate: boolean
}

export interface PostdotPublicationOutcomeEmailInput {
    readonly email: string
    readonly title: string
    readonly body: string
    /** `body` as runs; without it the body renders as one line. */
    readonly bodySegments?: readonly EmailBodySegment[]
    readonly url: string
    /** Label of the action button, defaults to opening the publication. */
    readonly actionLabel?: string
    /**
     * The closing line, defaults to the project outcome subscription note. A personal alert
     * passes null: its reader subscribed to that alert, not to project outcome emails.
     */
    readonly notice?: string | null
    /** The reader's language, so an Arabic or Persian alert is written right to left. */
    readonly lang?: string
    readonly dir?: 'ltr' | 'rtl'
}

export function PublicationOutcomeEmail({
    title,
    body,
    bodySegments,
    url,
    actionLabel = 'Open publication',
    notice = 'You enabled outcome emails for this project. Manage them in Postdot notification preferences.',
    lang,
    dir,
}: PostdotPublicationOutcomeEmailInput) {
    return (
        <PostdotEmailLayout preview={title} title={title} lang={lang} dir={dir}>
            {/* The words take the reader's script; the chrome keeps the brand faces. */}
            <Text style={{ ...emailStyles.text, fontFamily: emailSansFontFamily(lang) }}>
                {bodySegments === undefined
                    ? body
                    : bodySegments.map((segment, index) =>
                          segment.isolate ? (
                              <bdi key={index}>{segment.text}</bdi>
                          ) : (
                              <React.Fragment key={index}>{segment.text}</React.Fragment>
                          )
                      )}
            </Text>
            <Text style={emailStyles.action}>
                <Button href={url} style={emailStyles.button}>
                    {actionLabel}
                </Button>
            </Text>
            {notice === null ? null : <Text style={emailStyles.notice}>{notice}</Text>}
        </PostdotEmailLayout>
    )
}
