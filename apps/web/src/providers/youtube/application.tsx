import { Button } from '@postdot/ui/components/button'
import { useState } from 'react'

import * as m from '@/paraglide/messages.js'

import type {
    ProviderApplicationDefinition,
    ProviderApplicationFieldsProps,
} from '../application-contract'
import { oauthApplicationRules } from '../oauth-application'
import { OAuthApplicationFields } from '../oauth-application-fields'

export const application: ProviderApplicationDefinition = {
    ...oauthApplicationRules,
    label: () => 'YouTube',
    Fields: YouTubeApplicationFields,
}

function YouTubeApplicationFields(props: ProviderApplicationFieldsProps) {
    const callback = props.callbacks.youtube
    const [copyState, setCopyState] = useState<'copied' | 'failed' | null>(null)
    return (
        <>
            <OAuthApplicationFields
                {...props}
                fields={{
                    callback: 'youtube',
                    callbackHelp: m.youtube_callback_hint,
                }}
            />
            {callback ? (
                <div className="flex flex-wrap items-center gap-2">
                    <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={async () => {
                            try {
                                await navigator.clipboard.writeText(callback)
                                setCopyState('copied')
                            } catch {
                                setCopyState('failed')
                            }
                        }}>
                        {m.common_copy()}
                    </Button>
                    {copyState ? (
                        <span role="status" className="text-sm text-muted-foreground">
                            {copyState === 'copied'
                                ? m.youtube_callback_copied()
                                : m.youtube_callback_copy_failed()}
                        </span>
                    ) : null}
                </div>
            ) : null}
            <p className="text-sm text-muted-foreground">{m.youtube_oauth_testing_hint()}</p>
        </>
    )
}
