import { Button, buttonVariants } from '@postdot/ui/components/button'
import { useEffect, useState } from 'react'

import { useAssistantWorkspace } from '@/components/assistant-workspace-context'
import { EmptyState } from '@/components/empty-state'
import { assistantSettingsHref } from '@/lib/assistant-settings-location'
import { authApi } from '@/lib/auth-api'
import { buildDocsUrl, DOCS_PATHS } from '@/lib/docs-links'
import * as m from '@/paraglide/messages.js'

const assistantGuideUrl = buildDocsUrl(DOCS_PATHS.assistant)

export function AssistantAvailability({
    isAdmin,
    projectId,
    workspaceId,
}: {
    readonly isAdmin: boolean
    readonly projectId: string | null
    readonly workspaceId: string | null
}) {
    const { availability, refreshStatus, showStudio } = useAssistantWorkspace()
    const [demoMode, setDemoMode] = useState(false)

    useEffect(() => {
        if (availability !== 'not_configured' && availability !== 'no-model') return
        let cancelled = false
        authApi
            .getInstanceSetupStatus()
            .then(status => {
                if (!cancelled) setDemoMode(status.demoMode)
            })
            .catch(() => undefined)
        return () => {
            cancelled = true
        }
    }, [availability])

    if (availability === 'ready') return null
    if (availability === 'loading') {
        return (
            <p className="p-4 text-sm" role="status">
                {m.common_loading()}
            </p>
        )
    }

    const setup = availability === 'not_configured' || availability === 'no-model'
    const description =
        setup && demoMode
            ? m.assistant_unconfigured_demo_description()
            : {
                  handover: m.assistant_handover,
                  leader_unreachable: m.assistant_leader_unreachable,
                  runtime_unavailable: m.assistant_runtime_unavailable,
                  unreachable: m.assistant_temporarily_unreachable,
                  'no-model': isAdmin ? m.assistant_no_model_admin : m.assistant_no_model_member,
                  not_configured: isAdmin
                      ? m.assistant_unconfigured_admin
                      : m.assistant_unconfigured_member,
              }[availability]()
    const destination = assistantSettingsHref(
        projectId,
        workspaceId,
        setup ? 'assistant' : 'diagnostics'
    )

    return (
        <div className="flex min-w-0 flex-1 items-center justify-center">
            <EmptyState
                title={m.assistant_title()}
                titleLevel={1}
                description={description}
                action={
                    <>
                        {isAdmin && !(setup && demoMode) ? (
                            <a
                                className={buttonVariants()}
                                href={destination}
                                onClick={event => {
                                    if (
                                        event.button ||
                                        event.metaKey ||
                                        event.ctrlKey ||
                                        event.shiftKey ||
                                        event.altKey
                                    )
                                        return
                                    event.preventDefault()
                                    void showStudio(destination)
                                }}>
                                {setup ? m.assistant_open_settings() : m.diagnostics_title()}
                            </a>
                        ) : null}
                        {!setup ? (
                            <Button
                                variant={isAdmin ? 'ghost' : 'default'}
                                onClick={() => void refreshStatus()}>
                                {m.common_retry()}
                            </Button>
                        ) : null}
                        {setup ? (
                            <a
                                className={buttonVariants({
                                    variant: isAdmin && !demoMode ? 'outline' : 'default',
                                })}
                                href={assistantGuideUrl}
                                rel="noreferrer"
                                target="_blank">
                                {m.agent_connect_read_guide()}
                            </a>
                        ) : null}
                    </>
                }
            />
        </div>
    )
}
