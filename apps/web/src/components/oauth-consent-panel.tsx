import { defaultAgentAutonomy, type AgentAutonomy } from '@postdot/core'
import { Button } from '@postdot/ui/components/button'
import { Disclosure } from '@postdot/ui/components/disclosure'
import { PostdotLogo } from '@postdot/ui/components/postdot-logo'
import { cn } from '@postdot/ui/lib/utils'
import { CheckIcon } from '@solar-icons/react/linear/check'
import { Link, useNavigate } from '@tanstack/react-router'
import { useCallback, useEffect, useState, type ReactNode } from 'react'

import { AgentAutonomyChoice } from '@/components/agent-autonomy-choice'
import { capabilityLabel } from '@/components/user-api-keys-actions'
import { api, ApiError, formatApiError, type UserApiKeyCapability } from '@/lib/api'
import { useLanguage } from '@/lib/i18n'
import * as m from '@/paraglide/messages.js'

type ConsentDetail = Awaited<ReturnType<typeof api.getOAuthConsentRequest>>
type ProjectOption = { readonly id: string; readonly name: string }

export interface OAuthConsentDecision {
    readonly projectIds: readonly string[]
    readonly capabilities: readonly string[]
}

interface OAuthConsentPanelProps {
    readonly kind: 'authorize' | 'device'
    readonly loadDetail: () => Promise<ConsentDetail>
    readonly onApprove: (
        decision: OAuthConsentDecision
    ) => Promise<{ readonly redirectTo?: string }>
    readonly onDeny: () => Promise<{ readonly redirectTo?: string }>
    readonly onUnauthorized: () => void
}

/** Calm centered column for the standalone OAuth consent and device pages (DESIGN.md). */
export function OAuthPageShell({ children }: { readonly children: ReactNode }) {
    return (
        <main className="min-h-svh bg-background px-4 py-8 text-foreground sm:py-12">
            <div className="mx-auto w-full max-w-xl">
                <div className="flex items-center gap-2.5">
                    <PostdotLogo className="size-7" />
                    <span className="font-heading text-lg font-semibold">Postdot</span>
                </div>
                <div className="mt-8">{children}</div>
            </div>
        </main>
    )
}

/**
 * The client as the screen names it. A client may call itself anything, so the name
 * never stands alone: it carries a host and a marker that the name is its own claim
 * rather than something the installation verified. A client identified by a metadata
 * document shows the host of that document; a client that registered itself shows the
 * host it will send the browser back to, which is the fact an operator can check.
 */
export function ConsentClientIdentity({
    clientName,
    clientHost,
    redirectUriHost,
    selfDeclared,
}: {
    readonly clientName: string
    readonly clientHost: string | null
    readonly redirectUriHost: string | null
    readonly selfDeclared: boolean
}) {
    const sourceHost = clientHost ?? redirectUriHost
    return (
        <>
            <h1 className="text-lg font-semibold">
                {m.oauth_consent_title({ client: clientName })}
            </h1>
            {sourceHost === null && !selfDeclared ? null : (
                <div
                    className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm"
                    data-testid="oauth-consent-name-source">
                    {sourceHost === null ? null : (
                        <span className="font-mono text-foreground">{sourceHost}</span>
                    )}
                    {selfDeclared ? (
                        <span className="inline-flex rounded-sm border px-1.5 py-0.5 text-xs font-medium text-muted-foreground">
                            {m.oauth_consent_name_self_declared_label()}
                        </span>
                    ) : null}
                </div>
            )}
        </>
    )
}

const postRights = {
    drafts: ['publication:draft'],
    asks: ['publication:manage'],
    full: ['publication:manage', 'publication:dispatch'],
} as const satisfies Record<AgentAutonomy, readonly string[]>
const isPostRight = (capability: string) =>
    Object.values(postRights).some(rights => (rights as readonly string[]).includes(capability))

/**
 * What approving grants. A client may ask for publishing itself, so only the level the person
 * chooses gives it: the page would otherwise grant what it does not show. A client that asked to
 * read only is offered no level.
 */
export function consentedCapabilities(
    detail: Pick<ConsentDetail, 'defaultCapabilities'>,
    autonomy: AgentAutonomy
): string[] {
    const others = detail.defaultCapabilities.filter(capability => !isPostRight(capability))
    return writesPosts(detail) ? [...others, ...postRights[autonomy]] : others
}

export const writesPosts = (detail: Pick<ConsentDetail, 'defaultCapabilities'>): boolean =>
    detail.defaultCapabilities.some(isPostRight)

type PanelState = 'loading' | 'unavailable' | 'ready' | 'done' | 'denied'

/**
 * Standalone OAuth pages need a session before their APIs answer. Without one,
 * the person signs in first and returns to this page through the login
 * continuation, which allowlists the consent and device paths.
 */
export function useOAuthSession() {
    const navigate = useNavigate()
    const [ready, setReady] = useState(false)
    const toLogin = useCallback(() => {
        const continuation = `${window.location.pathname}${window.location.search}`
        void navigate({ to: '/login', search: { continue: continuation } })
    }, [navigate])
    useEffect(() => {
        let live = true
        void api
            .getSession()
            .then(session => {
                if (!live) return
                if (session === null) toLogin()
                else setReady(true)
            })
            .catch(() => {
                if (live) toLogin()
            })
        return () => {
            live = false
        }
    }, [toLogin])
    return { ready, toLogin }
}

export function OAuthConsentPanel({
    kind,
    loadDetail,
    onApprove,
    onDeny,
    onUnauthorized,
}: OAuthConsentPanelProps) {
    useLanguage()
    const [state, setState] = useState<PanelState>('loading')
    const [detail, setDetail] = useState<ConsentDetail | null>(null)
    const [projects, setProjects] = useState<readonly ProjectOption[]>([])
    const [selected, setSelected] = useState<ReadonlySet<string>>(new Set())
    const [autonomy, setAutonomy] = useState<AgentAutonomy>(defaultAgentAutonomy)
    const [pending, setPending] = useState(false)
    const [error, setError] = useState<string | null>(null)

    useEffect(() => {
        let cancelled = false
        void (async () => {
            try {
                const [loadedDetail, projectResponse] = await Promise.all([
                    loadDetail(),
                    api.listProjects(),
                ])
                if (cancelled) return
                setDetail(loadedDetail)
                setProjects(
                    projectResponse.projects.filter(({ id }) =>
                        loadedDetail.grantableProjectIds.includes(id)
                    )
                )
                setState('ready')
            } catch (caughtError) {
                if (cancelled) return
                if (caughtError instanceof ApiError && caughtError.status === 401) {
                    onUnauthorized()
                    return
                }
                setState('unavailable')
            }
        })()
        return () => {
            cancelled = true
        }
        // loadDetail identity is stable per mount in both routes.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [])

    function toggleProject(projectId: string) {
        setSelected(current => {
            const next = new Set(current)
            if (next.has(projectId)) next.delete(projectId)
            else next.add(projectId)
            return next
        })
    }

    async function decide(approve: boolean) {
        if (detail === null) return
        setPending(true)
        setError(null)
        try {
            if (approve) {
                const capabilities = consentedCapabilities(detail, autonomy)
                const result = await onApprove({
                    projectIds: projects
                        .filter(project => selected.has(project.id))
                        .map(project => project.id),
                    capabilities,
                })
                if (result.redirectTo !== undefined) {
                    window.location.assign(result.redirectTo)
                    return
                }
                setState('done')
            } else {
                const result = await onDeny()
                if (result.redirectTo !== undefined) {
                    window.location.assign(result.redirectTo)
                    return
                }
                setState('denied')
            }
        } catch (caughtError) {
            if (caughtError instanceof ApiError && caughtError.status === 401) {
                onUnauthorized()
                return
            }
            if (
                caughtError instanceof ApiError &&
                (caughtError.status === 404 || caughtError.status === 409)
            ) {
                setState('unavailable')
                return
            }
            // Access was taken away while this page was open.
            const refused =
                caughtError instanceof ApiError && caughtError.code === 'invalid_project_access'
                    ? projects.find(({ id }) => caughtError.blockers.includes(id))
                    : undefined
            setError(
                refused === undefined
                    ? formatApiError(caughtError)
                    : m.oauth_consent_project_refused_error({ project: refused.name })
            )
        } finally {
            setPending(false)
        }
    }

    if (state === 'loading') {
        return (
            <p className="text-sm text-muted-foreground" role="status">
                {m.oauth_consent_loading()}
            </p>
        )
    }

    if (state === 'unavailable') {
        return (
            <section className="rounded-md border bg-surface-raised p-6">
                <h1 className="text-lg font-semibold">{m.oauth_consent_unavailable_title()}</h1>
                <p className="mt-2 text-sm text-muted-foreground">
                    {m.oauth_consent_unavailable_description()}
                </p>
            </section>
        )
    }

    if (state === 'done' || state === 'denied') {
        return (
            <section className="rounded-md border bg-surface-raised p-6">
                <div className="flex items-start gap-3">
                    <CheckIcon
                        aria-hidden="true"
                        className="mt-0.5 size-6 shrink-0 text-state-published"
                    />
                    <div className="min-w-0">
                        <h1 className="text-lg font-semibold">
                            {state === 'done'
                                ? kind === 'device'
                                    ? m.oauth_device_done_title()
                                    : m.oauth_consent_done_title()
                                : m.oauth_consent_denied_title()}
                        </h1>
                        <p className="mt-2 text-sm text-muted-foreground">
                            {state === 'done'
                                ? kind === 'device'
                                    ? m.oauth_device_done_description()
                                    : m.oauth_consent_done_description()
                                : m.oauth_consent_denied_description()}
                        </p>
                    </div>
                </div>
            </section>
        )
    }

    if (detail === null) return null
    const otherCapabilities = consentedCapabilities(detail, autonomy).filter(
        capability => !isPostRight(capability)
    )
    return (
        <section className="rounded-md border bg-surface-raised p-6">
            <ConsentClientIdentity
                clientName={detail.clientName}
                clientHost={detail.clientHost}
                redirectUriHost={detail.redirectUriHost}
                selfDeclared={detail.unverified}
            />

            <div className="mt-5">
                <h2 className="text-sm font-medium">{m.oauth_consent_projects()}</h2>
                <p className="mt-1 text-xs text-muted-foreground">
                    {m.oauth_consent_projects_help()}
                </p>
                {projects.length === 0 ? (
                    <p className="mt-3 text-sm text-muted-foreground">
                        {m.oauth_consent_unavailable_description()}
                    </p>
                ) : (
                    <div
                        role="group"
                        aria-label={m.oauth_consent_projects()}
                        className="mt-2.5 space-y-0.5 rounded-md bg-surface-inset p-1.5">
                        {projects.map(project => {
                            const checked = selected.has(project.id)
                            return (
                                <button
                                    key={project.id}
                                    type="button"
                                    role="checkbox"
                                    aria-checked={checked}
                                    className="flex w-full items-center gap-2 rounded-[8px] px-2.5 py-1.5 text-start text-sm text-foreground transition-colors hover:bg-surface-hover focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none aria-checked:bg-surface-hover"
                                    onClick={() => toggleProject(project.id)}>
                                    <span
                                        aria-hidden="true"
                                        className={cn(
                                            'flex size-4 shrink-0 items-center justify-center rounded-[4px] border',
                                            checked
                                                ? 'border-transparent bg-surface-selected text-foreground'
                                                : 'border-border bg-transparent'
                                        )}>
                                        {checked ? <CheckIcon className="size-3" /> : null}
                                    </span>
                                    <span className="min-w-0 flex-1 truncate">
                                        <bdi>{project.name}</bdi>
                                    </span>
                                </button>
                            )
                        })}
                    </div>
                )}
            </div>

            {writesPosts(detail) ? (
                <div className="mt-5">
                    <AgentAutonomyChoice
                        disabled={pending}
                        value={autonomy}
                        onChange={setAutonomy}
                    />
                </div>
            ) : null}
            <div className="mt-5">
                <h2 className="text-sm font-medium">{m.oauth_consent_actions()}</h2>
                <ul className="mt-2 grid gap-1 text-sm text-muted-foreground">
                    {otherCapabilities.map(capability => (
                        <li key={capability}>
                            {capabilityLabel(capability as UserApiKeyCapability)}
                        </li>
                    ))}
                </ul>
            </div>

            <Disclosure
                className="mt-5 rounded-md border border-border/60 bg-surface-inset/30 px-3"
                summary={
                    <span className="text-xs font-medium text-muted-foreground">
                        {m.oauth_consent_details_label()}
                    </span>
                }
                summaryClassName="flex min-h-9 cursor-pointer list-none items-center justify-between py-2 marker:hidden [&::-webkit-details-marker]:hidden">
                <div className="space-y-1.5 pb-3 text-xs text-muted-foreground">
                    <p>
                        {m.oauth_consent_description({ client: detail.clientName })}{' '}
                        {m.oauth_consent_revoke_hint()}{' '}
                        <Link
                            to="/dashboard/preferences/api-keys"
                            className="text-link underline-offset-2 hover:underline">
                            {m.oauth_grants_title()}
                        </Link>
                        .
                    </p>
                    {detail.redirectUriHost === null ? null : (
                        <p>{m.oauth_consent_redirect_host({ host: detail.redirectUriHost })}</p>
                    )}
                    {!detail.resource.endsWith('/mcp') ? (
                        <p>{m.oauth_consent_resource_api()}</p>
                    ) : null}
                </div>
            </Disclosure>

            {error !== null ? (
                <p className="mt-4 text-sm text-state-failed" role="alert">
                    {error}
                </p>
            ) : null}

            <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                <Button
                    type="button"
                    variant="ghost"
                    disabled={pending}
                    onClick={() => void decide(false)}>
                    {m.oauth_consent_deny()}
                </Button>
                <Button
                    type="button"
                    disabled={pending || selected.size === 0}
                    onClick={() => void decide(true)}>
                    {m.oauth_consent_approve()}
                </Button>
            </div>
        </section>
    )
}
