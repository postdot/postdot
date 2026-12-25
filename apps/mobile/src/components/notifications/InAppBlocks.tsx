import { useState } from 'react'

import { sendEmailVerification } from '../../lib/account'
import { isAuthenticationError } from '../../lib/api'
import {
    listInAppNotices,
    noticeWords,
    readEmailAlerts,
    setEmailAlerts,
    setInAppNotice,
} from '../../lib/notifications'
import { queryKeys } from '../../lib/query-cache'
import { refusalWord } from '../../lib/refusals'
import { useApp } from '../../lib/state'
import { useCachedQuery } from '../../lib/use-query'
import { ProjectMark } from '../brand/ProjectMark'
import { GroupedSection } from '../primitives/GroupedSection'
import { placePicture } from '../primitives/menu-types'
import { MenuRow } from '../primitives/MenuRow'
import { SettingsRow } from '../primitives/SettingsRow'
import { SwitchRow } from '../primitives/SwitchRow'
import { Block } from '../project/Block'
import { showToast } from '../Toast'

/** What the list inside Postdot keeps, whatever the channels do. */
export function InAppBlock() {
    const { say, client, expireSession } = useApp()
    const [busy, setBusy] = useState<string | null>(null)
    const query = useCachedQuery(client === null ? null : queryKeys.inAppNotices(), () =>
        listInAppNotices(client!)
    )
    if (client === null || query.data === undefined) return null

    async function change(kind: string, wanted: boolean) {
        const before = query.data
        setBusy(kind)
        query.mutate(now =>
            (now ?? []).map(one => (one.kind === kind ? { ...one, inAppEnabled: wanted } : one))
        )
        try {
            await setInAppNotice(client!, { kind, inAppEnabled: wanted })
        } catch (caught) {
            if (before !== undefined) query.mutate(before)
            if (isAuthenticationError(caught)) void expireSession()
            else showToast(say(refusalWord(caught)))
        } finally {
            setBusy(null)
        }
    }

    return (
        <GroupedSection title={say('notifications_preferences_label')}>
            {query.data.flatMap(({ kind, inAppEnabled }) => {
                const words = noticeWords[kind]
                return words === undefined
                    ? []
                    : [
                          <SwitchRow
                              key={kind}
                              label={say(words.label)}
                              {...(words.hint === undefined ? {} : { hint: say(words.hint) })}
                              value={inAppEnabled}
                              disabled={busy !== null}
                              onChange={wanted => void change(kind, wanted)}
                          />,
                      ]
            })}
        </GroupedSection>
    )
}

/** Failures sent by email, project by project. */
export function ProjectAlertsBlock() {
    const { say, client, connection, projectId, projects, expireSession } = useApp()
    const [chosen, setChosen] = useState(projectId)
    const [busy, setBusy] = useState(false)
    const [asked, setAsked] = useState(false)
    const project = projects.find(({ id }) => id === chosen)
    const query = useCachedQuery(
        client === null || project === undefined ? null : queryKeys.emailAlerts(project.id),
        () => readEmailAlerts(client!, project!.id)
    )
    if (client === null || connection === null || project === undefined) return null
    const alerts = query.data
    const { email = null, available = false, verified = false } = alerts ?? {}

    async function run(work: () => Promise<void>) {
        setBusy(true)
        try {
            await work()
        } catch (caught) {
            if (isAuthenticationError(caught)) void expireSession()
            else showToast(say(refusalWord(caught)))
        } finally {
            setBusy(false)
        }
    }

    const note =
        alerts === undefined
            ? query.error === null
                ? say('common_loading')
                : say('common_settings_load_error_message')
            : !available
              ? say('notification_email_unavailable')
              : !verified
                ? asked
                    ? say('notification_email_verification_requested')
                    : say('notification_email_verify')
                : alerts.lastDeliveryState === 'failed' || alerts.lastDeliveryState === 'ambiguous'
                  ? say('notification_email_delivery_failed')
                  : say('notification_email_description', { email: email ?? '' })
    return (
        <Block note={note}>
            <GroupedSection title={say('notification_email_title', { project: project.name })}>
                {projects.length < 2 ? null : (
                    <MenuRow
                        icon={<ProjectMark project={project} server={connection} size={24} />}
                        label={say('nav_project')}
                        value={project.name}
                        disabled={busy}
                        groups={[
                            projects.map(project => ({
                                id: project.id,
                                label: project.name,
                                picture: placePicture(project),
                                selected: project.id === chosen,
                                onPress: () => setChosen(project.id),
                            })),
                        ]}
                    />
                )}
                <SwitchRow
                    label={say('notification_email_toggle')}
                    value={alerts?.enabled ?? false}
                    // Turning it off stays possible when the email itself no longer works.
                    disabled={
                        busy ||
                        alerts === undefined ||
                        (!alerts.enabled && (!available || !verified))
                    }
                    onChange={enabled =>
                        void run(async () => {
                            query.mutate(await setEmailAlerts(client, project.id, enabled))
                        })
                    }
                />
                {available && !verified && email !== null ? (
                    <SettingsRow
                        label={
                            asked
                                ? say('notification_email_check_verification')
                                : say('notification_email_send_verification')
                        }
                        showChevron={false}
                        disabled={busy}
                        onPress={() =>
                            void run(async () => {
                                if (asked) await query.refresh()
                                else {
                                    await sendEmailVerification(connection, email)
                                    setAsked(true)
                                }
                            })
                        }
                    />
                ) : null}
            </GroupedSection>
        </Block>
    )
}
