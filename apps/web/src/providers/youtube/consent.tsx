import { Checkbox } from '@postdot/ui/components/checkbox'
import { Field, FieldLabel } from '@postdot/ui/components/field'
import { youtubeUploadConsent } from '@postdot/youtube/upload-consent'

import * as m from '@/paraglide/messages.js'

import type { ProviderFieldProps } from '../contract'

export default function YouTubeConsent({
    target,
    value,
    disabled,
    fieldId,
    onChange,
    error,
}: ProviderFieldProps) {
    const consent = target ? youtubeUploadConsent(target) : null
    return (
        <div className="grid gap-3 text-sm">
            <p>{m.youtube_consent_notice()}</p>
            <div className="flex flex-wrap gap-x-3 gap-y-1">
                <a
                    href="https://m.youtube.com/terms"
                    target="_blank"
                    rel="noreferrer"
                    className="underline underline-offset-2 sm:hidden">
                    {m.youtube_terms()}
                </a>
                <a
                    href="https://www.youtube.com/t/terms"
                    target="_blank"
                    rel="noreferrer"
                    className="hidden underline underline-offset-2 sm:inline">
                    {m.youtube_terms()}
                </a>
                {[
                    [
                        'https://www.youtube.com/howyoutubeworks/policies/community-guidelines/',
                        m.youtube_guidelines(),
                    ],
                    ['https://www.youtube.com/yt/copyright/', m.youtube_copyright()],
                    ['https://policies.google.com/privacy', m.youtube_privacy_policy()],
                ].map(([href, label]) => (
                    <a
                        key={href}
                        href={href}
                        target="_blank"
                        rel="noreferrer"
                        className="underline underline-offset-2">
                        {label}
                    </a>
                ))}
            </div>
            <Field orientation="horizontal">
                <Checkbox
                    id={fieldId}
                    checked={consent !== null && value === consent}
                    disabled={disabled || consent === null}
                    onCheckedChange={checked =>
                        onChange(checked ? (consent ?? undefined) : undefined)
                    }
                />
                <FieldLabel htmlFor={fieldId}>{m.youtube_consent_accept()}</FieldLabel>
            </Field>
            {error ? (
                <p className="text-destructive-foreground" role="alert">
                    {error}
                </p>
            ) : null}
        </div>
    )
}
