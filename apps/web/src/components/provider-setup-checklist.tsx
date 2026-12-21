import { Button } from '@postdot/ui/components/button'
import { cn } from '@postdot/ui/lib/utils'
import { AltArrowDownIcon } from '@solar-icons/react/linear/alt-arrow-down'
import { useState } from 'react'

import { ApplicationPlatformMark } from '@/components/provider-application-form-fields'
import { CopyableSecretBox, CopyButton } from '@/components/secret-box'
import { SettingsCard, SettingsRow, SettingsStatusLine } from '@/components/settings-layout'
import { SetupGuideLink } from '@/components/setup-guide-link'
import { StatusText, type StatusTone } from '@/components/status-text'
import {
    type ProviderSetupChecklist,
    type ProviderSetupRow,
    type ProviderSetupTest,
    type ProviderSetupTestStep,
} from '@/lib/api'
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
            return { label: m.provider_setup_state_callback_needed_label(), tone: 'attention' }
        case 'needs_review':
            return { label: m.provider_setup_state_needs_review_label(), tone: 'attention' }
        case 'ready':
            return { label: m.provider_setup_state_ready_label(), tone: 'neutral' }
        default:
            return { label: m.provider_setup_state_not_set_up_label(), tone: 'neutral' }
    }
}

export function publicUrlWarning(publicUrl: ProviderSetupChecklist['publicUrl']): string | null {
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

/** One test run: the platform's answer, or the fact that it never arrived. */
export interface ProviderSetupTestOutcome {
    readonly providerId: string
    readonly result: ProviderSetupTest | null
    readonly failed: boolean
}

/** What the test stopped at, in the operator's words, with its own tone. */
function testStepWord(step: ProviderSetupTestStep): {
    readonly label: string
    readonly tone: StatusTone
} {
    switch (step) {
        case 'ready':
            return { label: m.provider_setup_test_ready_note(), tone: 'neutral' }
        case 'not_configured':
            return { label: m.provider_setup_test_not_configured_note(), tone: 'attention' }
        case 'callback_mismatch':
            return { label: m.provider_setup_test_callback_mismatch_note(), tone: 'attention' }
        case 'unreachable':
            return { label: m.provider_setup_test_unreachable_note(), tone: 'attention' }
        case 'wrong_client_id':
            return { label: m.provider_setup_test_wrong_client_id_note(), tone: 'attention' }
        case 'wrong_secret':
            return { label: m.provider_setup_test_wrong_secret_note(), tone: 'attention' }
        case 'missing_scope':
            return { label: m.provider_setup_test_missing_scope_note(), tone: 'attention' }
        default:
            return { label: m.provider_setup_test_not_reviewed_note(), tone: 'attention' }
    }
}

// The step is a sentence, so it wraps; StatusText is built for one word and
// would clip it. The colour still marks the step that asks for work.
const testToneClass: Record<StatusTone, string> = {
    attention: 'text-state-attention',
    critical: 'text-state-failed',
    neutral: 'text-muted-foreground',
    positive: 'text-state-published',
    progress: 'text-state-queued',
}

function testCheckNote(checked: ProviderSetupTest['checked']): string {
    switch (checked) {
        case 'credentials':
            return m.provider_setup_test_checked_credentials_note()
        case 'reachability':
            return m.provider_setup_test_checked_reachability_note()
        default:
            return m.provider_setup_test_checked_configuration_note()
    }
}

/** The one real question the platform allows, and what it answered. */
function SetupTest({
    disabled,
    failed,
    onTest,
    result,
    row,
    testing,
}: {
    readonly disabled: boolean
    readonly failed: boolean
    readonly onTest: (row: ProviderSetupRow) => void
    readonly result: ProviderSetupTest | null
    readonly row: ProviderSetupRow
    readonly testing: boolean
}) {
    const word = result === null ? null : testStepWord(result.step)
    return (
        <div className="space-y-1.5">
            <h4 className="text-xs font-semibold text-muted-foreground">
                {m.provider_setup_step_test_heading()}
            </h4>
            <Button
                disabled={disabled || testing}
                size="sm"
                type="button"
                variant="outline"
                onClick={() => onTest(row)}>
                {testing ? m.provider_setup_test_running_label() : m.provider_setup_test_button()}
            </Button>
            {failed ? (
                <p className="text-sm text-muted-foreground">
                    {m.provider_setup_test_failed_notice()}
                </p>
            ) : null}
            {result === null || word === null ? null : (
                <div className="space-y-1">
                    <p className={cn('text-sm', testToneClass[word.tone])}>{word.label}</p>
                    <p className="text-xs text-muted-foreground">{testCheckNote(result.checked)}</p>
                    {result.detail === null ? null : (
                        <p className="text-xs break-all text-muted-foreground">
                            {result.checked === 'configuration'
                                ? m.provider_setup_test_detail_address_label({
                                      detail: result.detail,
                                  })
                                : m.provider_setup_test_detail_platform_label({
                                      detail: result.detail,
                                  })}
                        </p>
                    )}
                </div>
            )}
        </div>
    )
}

/** The steps of one platform, in the order an operator works through them. */
function PlatformChecklist({
    disabled,
    failed,
    onConfigure,
    onTest,
    result,
    row,
    testing,
}: {
    readonly disabled: boolean
    readonly failed: boolean
    readonly onConfigure: (row: ProviderSetupRow) => void
    readonly onTest: (row: ProviderSetupRow) => void
    readonly result: ProviderSetupTest | null
    readonly row: ProviderSetupRow
    readonly testing: boolean
}) {
    return (
        <div className="space-y-4 px-4 pt-1 pb-4">
            <div className="space-y-1.5">
                <h4 className="text-xs font-semibold text-muted-foreground">
                    {m.provider_setup_step_callback_heading()}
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
                    {m.provider_setup_step_scopes_heading()}
                </h4>
                <p className="text-xs text-muted-foreground">{m.provider_setup_scopes_note()}</p>
                {/* The chips stay selectable text; one action copies the list the
                    platform's console takes, one scope per line. */}
                <ul className="flex flex-wrap gap-1.5">
                    {row.scopes.map(scope => (
                        <li key={scope} className="min-w-0 rounded-md bg-surface-field px-2 py-1">
                            <code className="min-w-0 text-xs break-all select-text">{scope}</code>
                        </li>
                    ))}
                </ul>
                <CopyButton
                    copiedLabel={m.provider_setup_copied()}
                    label={m.provider_setup_copy_all_scopes_button()}
                    size="sm"
                    text={row.scopes.join('\n')}
                    variant="outline"
                />
            </div>

            <div className="space-y-1.5">
                <h4 className="text-xs font-semibold text-muted-foreground">
                    {m.provider_setup_step_review_heading()}
                </h4>
                <p className="text-sm">{reviewNote(row.review)}</p>
            </div>

            <div className="space-y-1.5">
                <h4 className="text-xs font-semibold text-muted-foreground">
                    {m.provider_setup_step_credentials_heading()}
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

            <SetupTest
                disabled={disabled}
                failed={failed}
                onTest={onTest}
                result={result}
                row={row}
                testing={testing}
            />

            <SetupGuideLink provider={row.guide} />
        </div>
    )
}

/**
 * Compact setup reference shown inside the platform credentials step so the
 * operator has the exact callback URL, scopes and guide for the chosen
 * platform right beside the Client ID / Secret inputs.
 */
export function PlatformSetupSummary({
    defaultOpen = true,
    row,
}: {
    readonly defaultOpen?: boolean
    readonly row: ProviderSetupRow
}) {
    return (
        <details
            className="group rounded-lg border border-border/70 bg-surface-inset/40"
            open={defaultOpen || undefined}>
            <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-3 py-2 text-xs font-medium text-muted-foreground hover:text-foreground [&::-webkit-details-marker]:hidden">
                <span>{m.provider_setup_title()}</span>
                <AltArrowDownIcon
                    aria-hidden="true"
                    className="size-3.5 transition-transform duration-(--duration-fast) group-open:rotate-180"
                />
            </summary>
            <div className="space-y-3 border-t border-border/60 px-3 py-3">
                {row.callbackUrl !== null ? (
                    <div className="space-y-1">
                        <h3 className="text-xs font-medium text-muted-foreground">
                            {m.provider_setup_step_callback_heading()}
                        </h3>
                        <CopyableSecretBox
                            boxClassName="text-xs"
                            copiedLabel={m.provider_setup_copied()}
                            text={row.callbackUrl}>
                            {row.callbackUrl}
                        </CopyableSecretBox>
                    </div>
                ) : null}

                {row.scopes.length > 0 ? (
                    <div className="space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                            <h3 className="text-xs font-medium text-muted-foreground">
                                {m.provider_setup_step_scopes_heading()}
                            </h3>
                            <CopyButton
                                copiedLabel={m.provider_setup_copied()}
                                label={m.provider_setup_copy_all_scopes_button()}
                                size="sm"
                                text={row.scopes.join('\n')}
                                variant="ghost"
                            />
                        </div>
                        <ul className="flex flex-wrap gap-1">
                            {row.scopes.map(scope => (
                                <li
                                    key={scope}
                                    className="min-w-0 rounded-md bg-surface-field px-1.5 py-0.5">
                                    <code className="min-w-0 text-[11px] break-all select-text">
                                        {scope}
                                    </code>
                                </li>
                            ))}
                        </ul>
                    </div>
                ) : null}

                {row.review !== 'none' ? (
                    <p className="text-xs text-muted-foreground">{reviewNote(row.review)}</p>
                ) : null}

                <SetupGuideLink provider={row.guide} />
            </div>
        </details>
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
    hidePublicUrlWarning = false,
    onConfigure,
    onTest,
    testResult,
    testingProvider,
}: {
    readonly checklist: ProviderSetupChecklist
    readonly disabled: boolean
    readonly hidePublicUrlWarning?: boolean
    readonly onConfigure: (row: ProviderSetupRow) => void
    readonly onTest: (row: ProviderSetupRow) => void
    readonly testResult: ProviderSetupTestOutcome | null
    readonly testingProvider: string | null
}) {
    const [openId, setOpenId] = useState<string | null>(null)
    const warning = publicUrlWarning(checklist.publicUrl)
    return (
        <div className="space-y-3">
            {warning === null ? (
                <SettingsStatusLine>
                    {m.provider_setup_public_url_ok({ origin: checklist.publicUrl.value ?? '' })}
                </SettingsStatusLine>
            ) : hidePublicUrlWarning ? null : (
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
                                        failed={
                                            testResult?.providerId === row.providerId &&
                                            testResult.failed
                                        }
                                        onConfigure={onConfigure}
                                        onTest={onTest}
                                        result={
                                            testResult?.providerId === row.providerId
                                                ? (testResult.result ?? null)
                                                : null
                                        }
                                        row={row}
                                        testing={testingProvider === row.providerId}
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
