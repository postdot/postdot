import { Button, buttonVariants } from '@postdot/ui/components/button'

import { useAssistantWorkspace } from '@/components/assistant-workspace-context'
import { EmptyState } from '@/components/empty-state'
import { assistantSettingsHref } from '@/lib/assistant-settings-location'
import * as m from '@/paraglide/messages.js'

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
    if (availability === 'ready') return null
    if (availability === 'loading') {
        return (
            <p className="p-4 text-sm" role="status">
                {m.common_loading()}
            </p>
        )
    }

    const setup = availability === 'not_configured' || availability === 'no-model'
    const description = {
        handover: m.assistant_handover,
        leader_unreachable: m.assistant_leader_unreachable,
        runtime_unavailable: m.assistant_runtime_unavailable,
        unreachable: m.assistant_temporarily_unreachable,
        'no-model': isAdmin ? m.assistant_no_model_admin : m.assistant_no_model_member,
        not_configured: isAdmin ? m.assistant_unconfigured_admin : m.assistant_unconfigured_member,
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
                description={description}
                action={
                    (!setup || isAdmin) && (
                        <>
                            {isAdmin ? (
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
                        </>
                    )
                }
            />
        </div>
    )
}
