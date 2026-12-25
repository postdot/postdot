import { askName } from '../../lib/ask'
import { formatLocaleNumber } from '../../lib/dates'
import {
    readVideoRetention,
    RETENTION_MAX_DAYS,
    RETENTION_MIN_DAYS,
    setVideoRetention,
    typedDays,
} from '../../lib/project-settings'
import { queryCache, queryKeys } from '../../lib/query-cache'
import { useApp } from '../../lib/state'
import { useCachedQuery } from '../../lib/use-query'
import { GroupedSection } from '../primitives/GroupedSection'
import { SettingsRow } from '../primitives/SettingsRow'
import { SwitchRow } from '../primitives/SwitchRow'
import { showToast } from '../Toast'
import { ErrorBanner } from '../ui'
import { Block } from './Block'
import { useProjectChange } from './use-project-change'
import { useProjectRole } from './use-project-role'

/** How long published videos stay in the library before they go to its trash. */
export function RetentionBlock() {
    const { say, locale, client, projectId } = useApp()
    const role = useProjectRole()
    const { busy, change } = useProjectChange()
    const query = useCachedQuery(
        client === null || projectId === null ? null : queryKeys.videoRetention(projectId),
        () => readVideoRetention(client!, projectId!)
    )
    if (client === null || projectId === null) return null
    if (query.data === undefined)
        return query.error === null ? null : (
            <ErrorBanner
                message={say('project_video_retention_load_failed')}
                onRetry={() => void query.refresh()}
            />
        )
    const { videoRetentionDays: days, defaultRetentionDays } = query.data
    const locked = busy || role !== 'owner'
    const save = (next: number | null) =>
        void change(async () => {
            queryCache.set(
                queryKeys.videoRetention(projectId),
                await setVideoRetention(client, projectId, next)
            )
            showToast(say('project_video_retention_saved'))
        })
    const askDays = () =>
        askName(
            {
                title: say('project_video_retention_days'),
                detail: say('trash_settings_days_unit'),
                value: String(days ?? defaultRetentionDays),
                keyboardType: 'number',
                maxLength: 4,
                yes: say('common_save'),
                no: say('common_cancel'),
                validate: typed =>
                    typedDays(typed) === null
                        ? say('trash_settings_invalid', {
                              min: RETENTION_MIN_DAYS,
                              max: RETENTION_MAX_DAYS,
                          })
                        : null,
            },
            typed => {
                const next = typedDays(typed)
                if (next !== null && next !== days) save(next)
            }
        )
    return (
        <Block note={say('project_video_retention_description')}>
            <GroupedSection title={say('project_video_retention_title')}>
                <SwitchRow
                    label={say('project_video_retention_toggle')}
                    value={days !== null}
                    disabled={locked}
                    onChange={on => save(on ? defaultRetentionDays : null)}
                />
                {days === null ? null : (
                    <SettingsRow
                        label={say('project_video_retention_days')}
                        value={`${formatLocaleNumber(locale, days)} ${say('trash_settings_days_unit')}`}
                        {...(locked ? {} : { onPress: askDays })}
                    />
                )}
            </GroupedSection>
        </Block>
    )
}
