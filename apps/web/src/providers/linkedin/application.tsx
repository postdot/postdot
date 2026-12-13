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
export const application: ProviderApplicationDefinition = {
    ...oauthApplicationRules,
    label: m.provider_apps_provider_linkedin,
    subtitle: m.provider_apps_provider_linkedin_description,
    input: form => ({
        ...oauthApplicationRules.input(form),
        communityManagementEnabled: form.communityManagementEnabled,
        memberFeedReadEnabled: form.memberFeedReadEnabled,
    }),
    Fields: props => <OAuthApplicationFields {...props} fields={{}} />,
    Options: LinkedInOptions,
    Guide: () => <SetupGuideLink provider="linkedin" />,
}

function LinkedInOptions(props: ProviderApplicationFieldsProps) {
    return (
        <>
            <Field orientation="horizontal" className="items-start">
                <Switch
                    id="provider-application-linkedin-community-management-enabled"
                    checked={props.form.communityManagementEnabled}
                    onCheckedChange={checked =>
                        props.onFormChange(current => ({
                            ...current,
                            communityManagementEnabled: checked,
                        }))
                    }
                />
                <FieldContent>
                    <FieldLabel htmlFor="provider-application-linkedin-community-management-enabled">
                        <FieldTitle>
                            {m.provider_apps_linkedin_community_management_enabled()}
                        </FieldTitle>
                    </FieldLabel>
                    <FieldDescription>
                        {m.provider_apps_linkedin_community_management_enabled_help()}
                    </FieldDescription>
                </FieldContent>
            </Field>
            <Field orientation="horizontal" className="items-start">
                <Switch
                    id="provider-application-linkedin-member-feed-read-enabled"
                    disabled={!props.form.communityManagementEnabled}
                    checked={props.form.memberFeedReadEnabled}
                    onCheckedChange={checked =>
                        props.onFormChange(current => ({
                            ...current,
                            memberFeedReadEnabled: checked,
                        }))
                    }
                />
                <FieldContent>
                    <FieldLabel htmlFor="provider-application-linkedin-member-feed-read-enabled">
                        <FieldTitle>
                            {m.provider_apps_linkedin_member_feed_read_enabled()}
                        </FieldTitle>
                    </FieldLabel>
                    <FieldDescription>
                        {m.provider_apps_linkedin_member_feed_read_enabled_help()}
                    </FieldDescription>
                </FieldContent>
            </Field>
        </>
    )
}
