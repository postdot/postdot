import { Linking } from 'react-native'

import { useApp } from '../../lib/state'
import { studioKey, type StudioMessageKey } from '../../lib/studio-messages'
import { SolarIcon, type IconName } from '../Icon'
import { GroupedSection } from '../primitives/GroupedSection'
import { SettingsRow } from '../primitives/SettingsRow'
import { showToast } from '../Toast'

const SITE = 'https://postdot.app'
const REPOSITORY = 'https://github.com/postdot/postdot'

const links: readonly (readonly [IconName, StudioMessageKey, string])[] = [
    ['book', studioKey('help_docs'), `${SITE}/docs`],
    ['flag', studioKey('help_guides'), `${SITE}/docs/first-publication`],
    ['history', studioKey('help_releases'), `${SITE}/blog`],
    ['code', studioKey('help_source'), REPOSITORY],
    ['bug', studioKey('help_issue'), `${REPOSITORY}/issues/new/choose`],
]

/** The documentation and the people around Postdot, in the browser. */
export function HelpBlock() {
    const { say, theme } = useApp()
    return (
        <GroupedSection title={say('help_title')}>
            {links.map(([icon, label, url]) => (
                <SettingsRow
                    key={label}
                    icon={<SolarIcon name={icon} color={theme.muted} size={20} />}
                    label={say(label)}
                    onPress={() =>
                        void Linking.openURL(url).catch(() =>
                            showToast(say('api_action_unfinished'))
                        )
                    }
                />
            ))}
        </GroupedSection>
    )
}
