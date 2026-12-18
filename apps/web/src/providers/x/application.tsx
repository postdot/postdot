import {
    Field,
    FieldContent,
    FieldDescription,
    FieldLabel,
    FieldTitle,
} from '@postdot/ui/components/field'
import { Switch } from '@postdot/ui/components/switch'

import { SetupGuideLink } from '@/components/setup-guide-link'
import * as m from '@/paraglide/messages.js'

import type {
    ProviderApplicationDefinition,
    ProviderApplicationFieldsProps,
} from '../application-contract'
import { oauthApplicationRules } from '../oauth-application'
import { OAuthApplicationFields } from '../oauth-application-fields'

/** X removed quotes from its self-serve API plans, so the operator turns them on per application. */
export const application: ProviderApplicationDefinition = {
    ...oauthApplicationRules,
    label: m.provider_apps_provider_x,
    subtitle: m.provider_apps_provider_x_description,
    input: form => ({
        ...oauthApplicationRules.input(form),
        meteredReadsEnabled: form.meteredReadsEnabled,
        quotePostsEnabled: form.quotePostsEnabled,
    }),
    Fields: props => (
        <OAuthApplicationFields
            {...props}
            fields={{
                callback: 'x',
                callbackLabel: m.provider_apps_x_callback_uri,
                callbackHelp: m.provider_apps_x_callback_help,
            }}
        />
    ),
    Options: XOptions,
    Guide: () => <SetupGuideLink provider="x" />,
}

function XOptions(props: ProviderApplicationFieldsProps) {
    return (
        <>
            <Field orientation="horizontal" className="items-start">
                <Switch
                    id="provider-application-x-quote-posts"
                    checked={props.form.quotePostsEnabled}
                    onCheckedChange={checked =>
                        props.onFormChange(current => ({ ...current, quotePostsEnabled: checked }))
                    }
                />
                <FieldContent>
                    <FieldLabel htmlFor="provider-application-x-quote-posts">
                        <FieldTitle>{m.provider_apps_x_quote_posts()}</FieldTitle>
                    </FieldLabel>
                    <FieldDescription>{m.provider_apps_x_quote_posts_help()}</FieldDescription>
                </FieldContent>
            </Field>
            <Field orientation="horizontal" className="items-start">
                <Switch
                    id="provider-application-x-metered-reads-enabled"
                    checked={props.form.meteredReadsEnabled}
                    onCheckedChange={checked =>
                        props.onFormChange(current => ({
                            ...current,
                            meteredReadsEnabled: checked,
                        }))
                    }
                />
                <FieldContent>
                    <FieldLabel htmlFor="provider-application-x-metered-reads-enabled">
                        <FieldTitle>{m.provider_apps_x_metered_reads_enabled()}</FieldTitle>
                    </FieldLabel>
                    <FieldDescription>
                        {m.provider_apps_x_metered_reads_enabled_help()}
                    </FieldDescription>
                </FieldContent>
            </Field>
        </>
    )
}
