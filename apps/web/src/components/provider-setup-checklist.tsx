import { Button } from '@postdot/ui/components/button'
import { AltArrowDownIcon } from '@solar-icons/react/linear/alt-arrow-down'
import { useState } from 'react'

import { ApplicationPlatformMark } from '@/components/provider-application-form-fields'
import { CopyableSecretBox, CopyButton } from '@/components/secret-box'
import { SettingsCard, SettingsRow, SettingsStatusLine } from '@/components/settings-layout'
import { SetupGuideLink } from '@/components/setup-guide-link'
import { StatusText, type StatusTone } from '@/components/status-text'
import { type ProviderSetupChecklist, type ProviderSetupRow } from '@/lib/api'
import { buildDocsUrl, DOCS_PATHS } from '@/lib/docs-links'
import * as m from '@/paraglide/messages.js'
import { providerRegistry } from '@/providers/registry'

/**
 * One state word per platform, coloured only where it asks for work: a ready
 * platform, or one that is simply not set up, stays in the reader's own text
 * (ADR-103 §2: one status mark, never a pill repeated on every row).
 */
function stateWord(state: ProviderSetupRow['state']): {
    readonly label: string
    readonly tone: StatusTone
} {
    switch (state) {
        case 'needs_callback':
            return { label: m.provider_setup_state_needs_callback(), tone: 'attention' }
        case 'needs_review':
            return { label: m.provider_setup_state_needs_review(), tone: 'attention' }
        case 'ready':
            return { label: m.provider_setup_state_ready(), tone: 'neutral' }
        default:
            return { label: m.provider_setup_state_not_set_up(), tone: 'neutral' }
    }
}

function publicUrlWarning(publicUrl: ProviderSetupChecklist['publicUrl']): string | null {
    const origin = publicUrl.value ?? ''
    switch (publicUrl.problem) {
        case 'missing':
            return m.provider_setup_public_url_missing_note()
        case 'invalid':
            return m.provider_setup_public_url_invalid_note()
        case 'localhost':
            return m.provider_setup_public_url_localhost_note({ origin })
        case 'plain_http':
            return m.provider_setup_public_url_http_note({ origin })
        default:
            return null
    }
}

function reviewNote(review: ProviderSetupRow['review']): string {
    switch (review) {
        case 'conditional':
            return m.provider_setup_review_conditional_note()
        case 'required':
            return m.provider_setup_review_required_note()
        default:
            return m.provider_setup_review_none_note()
    }
}

/** The steps of one platform, in the order an operator works through them. */
function PlatformChecklist({
    disabled,
    onConfigure,
    row,
}: {
    readonly disabled: boolean
    readonly onConfigure: (row: ProviderSetupRow) => void
    readonly row: ProviderSetupRow
}) {
    return (
        <div className="space-y-4 px-4 pt-1 pb-4">
            <div className="space-y-1.5">
                <h4 className="text-xs font-semibold text-muted-foreground">
                    {m.provider_setup_step_callback()}
                </h4>
                {row.callbackUrl === null ? (
                    <p className="text-sm text-muted-foreground">
                        {m.provider_setup_callback_none_note()}
                    </p>
                ) : (
                    <>
                        <CopyableSecretBox
                            boxClassName="text-sm"
                            copiedLabel={m.provider_setup_copied()}
                            text={row.callbackUrl}>
                            {row.callbackUrl}
                        </CopyableSecretBox>
                        <p className="text-xs text-muted-foreground">
                            {m.provider_setup_callback_note()}
                        </p>
                    </>
                )}
            </div>

            <div className="space-y-1.5">
                <h4 className="text-xs font-semibold text-muted-foreground">
                    {m.provider_setup_step_scopes()}
                </h4>
                <p className="text-xs text-muted-foreground">{m.provider_setup_scopes_note()}</p>
                <ul className="flex flex-wrap gap-1.5">
                    {row.scopes.map(scope => (
                        <li
                            key={scope}
                            className="flex min-w-0 items-center gap-1 rounded-md bg-surface-field py-1 ps-2 pe-1">
                            <code className="min-w-0 truncate text-xs" title={scope}>
                                {scope}
                            </code>
                            <CopyButton
                                aria-label={m.provider_setup_copy_scope({ scope })}
                                className="shrink-0"
                                copiedLabel={m.provider_setup_copied()}
                                label={m.common_copy()}
                                size="sm"
                                text={scope}
                                variant="ghost"
                            />
                        </li>
                    ))}
                </ul>
            </div>

            <div className="space-y-1.5">
                <h4 className="text-xs font-semibold text-muted-foreground">
                    {m.provider_setup_step_review()}
                </h4>
                <p className="text-sm">{reviewNote(row.review)}</p>
            </div>

            <div className="space-y-1.5">
                <h4 className="text-xs font-semibold text-muted-foreground">
                    {m.provider_setup_step_credentials()}
                </h4>
                <p className="text-sm text-muted-foreground">
                    {row.credential === 'token'
                        ? m.provider_setup_credentials_token_note()
                        : row.application === null && row.state !== 'not_set_up'
                          ? // Configured without a saved application: the deployment
                            // supplies it through its environment.
                            m.provider_setup_credentials_deployment_note()
                          : m.provider_setup_credentials_application_note()}
                </p>
                {row.credential === 'application' ? (
                    <Button
                        disabled={disabled}
                        size="sm"
                        type="button"
                        variant="outline"
                        onClick={() => onConfigure(row)}>
                        {row.application === null
                            ? m.provider_setup_credentials_add()
                            : m.provider_setup_credentials_edit()}
                    </Button>
                ) : null}
            </div>

            <SetupGuideLink provider={row.guide} />
        </div>
    )
}

/**
 * The platform setup checklist (ADR-056 truthful readiness, ADR-091 provider
 * module ownership). One row per platform that needs an application of your
 * own, each with the exact callback this installation must register, the
 * scopes its provider package requests, the platform's review boundary, and
 * one state word for what is left.
 */
export function ProviderSetupRows({
    checklist,
    disabled,
    onConfigure,
}: {
    readonly checklist: ProviderSetupChecklist
    readonly disabled: boolean
    readonly onConfigure: (row: ProviderSetupRow) => void
}) {
    const [openId, setOpenId] = useState<string | null>(null)
    const warning = publicUrlWarning(checklist.publicUrl)
    return (
        <div className="space-y-3">
            {warning === null ? (
                <SettingsStatusLine>
                    {m.provider_setup_public_url_ok({ origin: checklist.publicUrl.value ?? '' })}
                </SettingsStatusLine>
            ) : (
                <SettingsStatusLine warning>
                    <span>{warning}</span>{' '}
                    <a
                        className="underline underline-offset-4 hover:text-foreground"
                        href={buildDocsUrl(DOCS_PATHS.providerConfiguration)}
                        rel="noopener noreferrer"
                        target="_blank">
                        {m.provider_setup_public_url_link()}
                    </a>
                </SettingsStatusLine>
            )}
            <SettingsCard>
                {checklist.providers.map(row => {
                    const name = providerRegistry.get(row.providerId)?.name ?? row.providerId
                    const expanded = openId === row.providerId
                    const word = stateWord(row.state)
                    return (
                        <article key={row.providerId}>
                            <SettingsRow
                                description={<StatusText tone={word.tone}>{word.label}</StatusText>}
                                media={<ApplicationPlatformMark providerId={row.providerId} />}
                                title={<h3>{name}</h3>}
                                control={
                                    <Button
                                        aria-controls={`platform-checklist-${row.providerId}`}
                                        aria-expanded={expanded}
                                        size="sm"
                                        variant="ghost"
                                        onClick={() =>
                                            setOpenId(current =>
                                                current === row.providerId ? null : row.providerId
                                            )
                                        }>
                                        {expanded
                                            ? m.provider_setup_close()
                                            : m.provider_setup_open()}
                                        <AltArrowDownIcon
                                            aria-hidden="true"
                                            className={
                                                expanded ? 'rotate-180 transition-transform' : ''
                                            }
                                        />
                                    </Button>
                                }
                            />
                            {expanded ? (
                                <div
                                    aria-label={m.provider_setup_region({ platform: name })}
                                    id={`platform-checklist-${row.providerId}`}
                                    role="region">
                                    <PlatformChecklist
                                        disabled={disabled}
                                        onConfigure={onConfigure}
                                        row={row}
                                    />
                                </div>
                            ) : null}
                        </article>
                    )
                })}
            </SettingsCard>
        </div>
    )
}
