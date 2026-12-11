import { CopyButton } from '@/components/secret-box'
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
                    <CopyButton
                        copiedLabel={m.youtube_callback_copied()}
                        failedLabel={m.youtube_callback_copy_failed()}
                        size="sm"
                        text={callback}
                        variant="outline"
                    />
                </div>
            ) : null}
            <p className="text-sm text-muted-foreground">{m.youtube_oauth_testing_hint()}</p>
        </>
    )
}
