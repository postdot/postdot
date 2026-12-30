import { useRouter } from 'expo-router'

import { botWords } from '../../lib/bot-words'
import { formatLocaleNumber } from '../../lib/dates'
import { readSources } from '../../lib/project-sources'
import { queryKeys } from '../../lib/query-cache'
import { useApp } from '../../lib/state'
import { useCachedQuery } from '../../lib/use-query'
import { SolarIcon } from '../Icon'
import { GroupedSection } from '../primitives/GroupedSection'
import { SettingsRow } from '../primitives/SettingsRow'
import { Block } from './Block'

/** The way to what Postdot may read. A server without sources shows nothing of it. */
export function SourcesBlock() {
    const { say, theme, locale, connection, projectId, projects } = useApp()
    const router = useRouter()
    const project = projects.find(({ id }) => id === projectId)
    const query = useCachedQuery(
        connection === null || projectId === null
            ? null
            : `${queryKeys.projectSources(projectId)}:row`,
        signal => readSources(connection!, projectId!, signal)
    )
    if (project === undefined || query.data == null) return null
    const { length } = query.data.sources
    return (
        <Block
            note={say('source_description', { bots: botWords(say).bots, project: project.name })}>
            <GroupedSection title={say('source_known_title', { project: project.name })}>
                <SettingsRow
                    icon={<SolarIcon name="book" color={theme.muted} size={22} />}
                    label={say('source_tab')}
                    {...(length === 0 ? {} : { value: formatLocaleNumber(locale, length) })}
                    onPress={() => router.push('/project-sources')}
                />
            </GroupedSection>
        </Block>
    )
}
