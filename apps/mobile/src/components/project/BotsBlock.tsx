import { useRouter } from 'expo-router'

import { useApp } from '../../lib/state'
import { SolarIcon } from '../Icon'
import { GroupedSection } from '../primitives/GroupedSection'
import { SettingsRow } from '../primitives/SettingsRow'
import { Block } from './Block'

/** The way to what the Assistant and the bots read, and to how they write. */
export function BotsBlock() {
    const { say, theme } = useApp()
    const router = useRouter()
    return (
        <Block note={say('project_bots_write_note')}>
            <GroupedSection>
                <SettingsRow
                    icon={<SolarIcon name="book" color={theme.muted} size={22} />}
                    label={say('project_bots_tab')}
                    onPress={() => router.push('/project-bots')}
                />
            </GroupedSection>
        </Block>
    )
}
