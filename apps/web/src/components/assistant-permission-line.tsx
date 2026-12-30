import type { PermissionNote } from '@postdot/core/assistant-permissions'
import { Button } from '@postdot/ui/components/button'
import { useQuery } from '@tanstack/react-query'

import { useAssistantWorkspace } from '@/components/assistant-workspace-context'
import {
    assistantPermissions,
    assistantPermissionsPath,
    permissionNoteText,
    useChangePermissions,
} from '@/lib/assistant-permissions'
import * as m from '@/paraglide/messages.js'

/** Under an action: what now goes without asking, or that this one just did. */
export function AssistantPermissionLine({ note }: { readonly note: PermissionNote }) {
    const workspace = useAssistantWorkspace()
    const { family, project } = note
    const saved = useQuery({
        ...assistantPermissions(project.id),
        enabled: note.kind === 'allowed',
    })
    const change = useChangePermissions(project.id)
    const now = saved.data?.families.find(line => line.family === family)
    // Taken back since, here or on the page.
    const withdrawn = now !== undefined && now.choice === 'ask'
    return (
        <div
            data-permission-line={note.kind}
            className="flex items-center justify-between gap-x-3 text-sm text-muted-foreground">
            <p role="status" className="min-w-0">
                <bdi>{withdrawn ? m.permission_withdrawn() : permissionNoteText(note)}</bdi>
            </p>
            {change.isError ? (
                <p role="alert" className="text-destructive-foreground">
                    {m.access_action_failed()}
                </p>
            ) : null}
            {note.kind === 'used' ? (
                <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() =>
                        void workspace.openBeside(
                            `${assistantPermissionsPath}?projectId=${encodeURIComponent(project.id)}`
                        )
                    }>
                    {m.permission_manage_button()}
                </Button>
            ) : withdrawn || now === undefined ? null : (
                <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={change.isPending}
                    onClick={() => change.mutate({ family, choice: note.before ?? null })}>
                    {m.common_undo()}
                </Button>
            )}
        </div>
    )
}
