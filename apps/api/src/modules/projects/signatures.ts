import { checkSignatureText, projectSignatureLimit, type ProjectSignature } from '@postdot/core'
import type { AccessStore, AssistantMemoryStore, ProjectSignatureStore } from '@postdot/db'

export class SignatureError extends Error {
    constructor(
        readonly status: 400 | 403 | 404 | 409,
        readonly code: string,
        message: string
    ) {
        super(message)
    }
}

export function checkedSignatureText(value: string) {
    const checked = checkSignatureText(value)
    if (checked.ok) return checked.text
    throw new SignatureError(
        400,
        'signature_invalid',
        checked.problem === 'empty'
            ? 'Write the signature text.'
            : 'A signature is at most 280 characters.'
    )
}

type Changes = {
    text?: string
    isDefault?: boolean
}
type Revision = Pick<ProjectSignature, 'id' | 'revision'>

function changed() {
    return new SignatureError(409, 'signature_changed', 'The signature has changed. Read it again.')
}

/**
 * Short reusable text blocks, such as hashtags or a sign-off. The project-editor rule matches
 * the guidelines and the channel sets. At most one signature per project is the default: setting
 * a new default clears the previous one inside the same transaction, and the partial unique
 * index on (project_id) where is_default = 1 is the backstop on both engines. Nothing is
 * appended at publish time; the composer puts the default text in the editor and the author
 * edits or removes it there.
 */
export function createProjectSignatureService({
    store,
    access,
    context,
    active,
}: {
    store: ProjectSignatureStore
    access: Pick<
        AccessStore,
        'canAccessProject' | 'isInstanceAdmin' | 'getProjectWorkspaceId' | 'canManageWorkspace'
    >
    context: Pick<AssistantMemoryStore, 'projectName'>
    active: (projectId: string) => Promise<boolean>
}) {
    async function canManage(userId: string, projectId: string) {
        if (!(await active(projectId))) return false
        if (await access.canAccessProject(projectId, userId, 'editor')) return true
        const workspaceId = await access.getProjectWorkspaceId(projectId)
        return workspaceId !== null && (await access.canManageWorkspace(workspaceId, userId))
    }

    async function canRead(userId: string, projectId: string) {
        return (
            (await context.projectName(projectId)) !== null &&
            ((await access.canAccessProject(projectId, userId)) ||
                (await access.isInstanceAdmin(userId)) ||
                (await canManage(userId, projectId)))
        )
    }

    async function requireManager(userId: string, projectId: string) {
        if (!(await canManage(userId, projectId)))
            throw new SignatureError(
                403,
                'forbidden',
                'Ask a project editor to update the signatures.'
            )
    }

    return {
        canManage,
        canRead,
        async list(userId: string, projectId: string) {
            if (!(await canRead(userId, projectId)))
                throw new SignatureError(404, 'not_found', 'Project not found.')
            return await store.list(projectId)
        },
        async save(userId: string, projectId: string, input: Changes, previous?: Revision) {
            return await store.transaction(async () => {
                await requireManager(userId, projectId)
                const signatures = await store.list(projectId)
                const current = previous && signatures.find(entry => entry.id === previous.id)
                if (previous && (!current || current.revision !== previous.revision))
                    throw changed()
                const text = checkedSignatureText(input.text ?? current?.text ?? '')
                const isDefault = input.isDefault ?? current?.isDefault ?? false
                if (current === undefined && signatures.length >= projectSignatureLimit)
                    throw new SignatureError(
                        409,
                        'signatures_full',
                        'The project already has the maximum number of signatures.'
                    )
                const now = Date.now()
                const id = current?.id ?? crypto.randomUUID()
                if (isDefault) await store.clearDefault(projectId, id)
                await store.save({
                    id,
                    projectId,
                    text,
                    isDefault,
                    createdBy: current?.createdBy ?? userId,
                    updatedBy: userId,
                    revision: (current?.revision ?? 0) + 1,
                    createdAt: current?.createdAt ?? now,
                    updatedAt: now,
                })
                return (await store.list(projectId)).find(entry => entry.id === id)!
            })
        },
        async remove(userId: string, projectId: string, id: string, revision?: number) {
            // Removing a signature that is already gone succeeds as a no-op, so a double submit
            // or a retry after a lost response is not an error.
            await store.transaction(async () => {
                await requireManager(userId, projectId)
                const current = (await store.list(projectId)).find(entry => entry.id === id)
                if (!current) return
                if (revision !== undefined && current.revision !== revision) throw changed()
                await store.remove(projectId, id)
            })
        },
    }
}

export type ProjectSignatureService = ReturnType<typeof createProjectSignatureService>
