import { Button } from '@postdot/ui/components/button'
import { toast } from '@postdot/ui/components/toast'
import { ClockCircleIcon } from '@solar-icons/react/linear/clock-circle'
import { useRouter } from '@tanstack/react-router'
import { useEffect, useState, type FormEvent } from 'react'

import {
    SettingsCard,
    SettingsErrorState,
    SettingsRow,
    SettingsSection,
} from '@/components/settings-layout'
import { TimeZoneCombobox } from '@/components/time-zone-combobox'
import { UnsavedChangesBar } from '@/components/unsaved-changes-bar'
import { api, formatApiError } from '@/lib/api'
import { useProjectDashboard } from '@/lib/dashboard-context'
import { useLanguage } from '@/lib/i18n'
import * as m from '@/paraglide/messages.js'

export function ProjectTimeZoneSection() {
    useLanguage()
    const router = useRouter()
    const { access, project, projectRole } = useProjectDashboard()
    const [timeZone, setTimeZone] = useState(project.timeZone)
    const [pending, setPending] = useState(false)
    const [error, setError] = useState<string | null>(null)

    useEffect(() => {
        setTimeZone(project.timeZone)
        setError(null)
    }, [project.id, project.timeZone])

    const canEditRole = projectRole === 'owner' || projectRole === 'editor'
    const canEdit = canEditRole && access.canWrite()
    const isDirty = timeZone !== project.timeZone

    async function handleSubmit(event: FormEvent<HTMLFormElement>) {
        event.preventDefault()
        if (!canEdit || pending || !isDirty) return

        setPending(true)
        setError(null)
        try {
            const updated = await api.updateProjectTimeZone(project.id, timeZone)
            setTimeZone(updated.timeZone)
            toast.add({
                title: m.project_timezone_saved(),
                type: 'success',
            })
            await router.invalidate()
        } catch (caughtError) {
            access.reportRefusal(caughtError)
            setError(formatApiError(caughtError))
        } finally {
            setPending(false)
        }
    }

    return (
        <SettingsSection
            id="project-timezone-title"
            title={m.project_timezone_title()}
            description={m.project_timezone_description()}>
            <SettingsCard>
                <form id="project-timezone-form" onSubmit={e => void handleSubmit(e)}>
                    <SettingsRow
                        description={
                            !canEditRole && access.status === 'confirmed'
                                ? m.project_timezone_viewer_note()
                                : undefined
                        }
                        htmlFor="project-timezone"
                        icon={<ClockCircleIcon />}
                        title={m.project_timezone_label()}
                        control={
                            <TimeZoneCombobox
                                disabled={!canEdit || pending}
                                id="project-timezone"
                                label={m.project_timezone_label()}
                                onValueChange={setTimeZone}
                                value={timeZone}
                            />
                        }
                    />
                </form>
            </SettingsCard>
            {error ? <SettingsErrorState message={error} /> : null}
            {canEditRole && isDirty ? (
                <UnsavedChangesBar message={m.common_unsaved_changes()}>
                    <Button
                        disabled={!canEdit || pending}
                        form="project-timezone-form"
                        type="submit">
                        {m.project_timezone_save()}
                    </Button>
                </UnsavedChangesBar>
            ) : null}
        </SettingsSection>
    )
}
