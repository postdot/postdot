import { ArrowRightUpIcon } from '@solar-icons/react/linear/arrow-right-up'

import { providerDocsUrl, type ProviderDocsSlug } from '@/lib/docs-links'
import { useLanguage } from '@/lib/i18n'
import * as m from '@/paraglide/messages.js'

/**
 * One discreet line under a provider dialog's description, for setups that
 * need work outside Postdot first (create a bot or app, grant scopes, copy a
 * self-hosted credential). Simple copy-a-token dialogs do not render this.
 */
export function SetupGuideLink({ provider }: { readonly provider: ProviderDocsSlug }) {
    useLanguage()
    return (
        <a
            className="inline-flex w-fit items-center gap-1 text-xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
            href={providerDocsUrl(provider)}
            rel="noopener noreferrer"
            target="_blank">
            {m.common_setup_guide()}
            <ArrowRightUpIcon aria-hidden="true" className="size-3" />
        </a>
    )
}
