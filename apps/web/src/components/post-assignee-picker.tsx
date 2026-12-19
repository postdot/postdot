import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from '@postdot/ui/components/select'
import { useMutation, useQuery } from '@tanstack/react-query'
import { useEffect, useState } from 'react'

import { api } from '@/lib/api'
import * as m from '@/paraglide/messages.js'

/**
 * Who owns this post. Only editors and owners are offered: they are the
 * members the notification projections can reach, so an assignment to
 * anyone else would silently never notify. Assigning to yourself is
 * allowed and simply sends no notification.
 */

interface PostAssigneePickerProps {
    readonly projectId: string
    readonly postId: string
    readonly assigneeUserId: string | null
    readonly readOnly?: boolean
}

export function PostAssigneePicker({
    projectId,
    postId,
    assigneeUserId,
    readOnly = false,
}: PostAssigneePickerProps) {
    const membersQuery = useQuery({
        queryKey: ['post-assignee-members', projectId],
        queryFn: () => api.listProjectMembers(projectId),
    })
    const members = (membersQuery.data?.members ?? []).filter(
        member => member.role === 'owner' || member.role === 'editor'
    )
    const [current, setCurrent] = useState<string | null>(assigneeUserId)

    useEffect(() => {
        setCurrent(assigneeUserId)
    }, [postId, assigneeUserId])

    const mutation = useMutation({
        mutationFn: (next: string | null) => api.setPostAssignee(projectId, postId, next),
        onSuccess: (data, next) => {
            const post = (data as { post?: { assigneeUserId?: string | null } }).post
            setCurrent(post?.assigneeUserId ?? next)
        },
        onError: () => setCurrent(assigneeUserId),
    })

    // A solo project has no assignee control: nobody else could own the post.
    if ((membersQuery.data?.members.length ?? 0) <= 1) return null

    if (readOnly) {
        const name = members.find(member => member.userId === current)?.name
        if (current === null) return null
        return (
            <p className="text-sm text-muted-foreground">
                {m.post_assignee_label()}:{' '}
                <span className="text-foreground">{name ?? current}</span>
            </p>
        )
    }

    return (
        <div className="flex items-center gap-3">
            <label htmlFor={`assignee-${postId}`} className="text-sm text-muted-foreground">
                {m.post_assignee_label()}
            </label>
            <Select
                value={current ?? 'none'}
                onValueChange={value => {
                    if (value === null) return
                    const next = value === 'none' ? null : value
                    setCurrent(next)
                    mutation.mutate(next)
                }}
                disabled={mutation.isPending || membersQuery.isPending}>
                <SelectTrigger id={`assignee-${postId}`} className="w-52">
                    <SelectValue>
                        {(value: string | null) =>
                            value === null || value === 'none'
                                ? m.post_assignee_unassigned_label()
                                : (members.find(member => member.userId === value)?.name ?? value)
                        }
                    </SelectValue>
                </SelectTrigger>
                <SelectContent>
                    <SelectItem value="none">{m.post_assignee_unassigned_label()}</SelectItem>
                    {members.map(member => (
                        <SelectItem key={member.userId} value={member.userId}>
                            {member.name}
                        </SelectItem>
                    ))}
                </SelectContent>
            </Select>
        </div>
    )
}
