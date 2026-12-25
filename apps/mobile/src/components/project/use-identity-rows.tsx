import { askName } from '../../lib/ask'
import type { Identity, IdentityTarget } from '../../lib/identity'
import { useApp } from '../../lib/state'
import { ProjectMark } from '../brand/ProjectMark'
import { SolarIcon } from '../Icon'
import { MenuRow } from '../primitives/MenuRow'
import { SettingsRow } from '../primitives/SettingsRow'
import { useIdentityImage } from '../use-identity-image'

/** How a project or a workspace is recognized: its picture, its name and its website. */
export function useIdentityRows(onChanged: () => Promise<void>) {
    const { say, theme, connection } = useApp()
    const identity = useIdentityImage(onChanged)
    return ({
        target,
        named,
        nameLabel,
        nameLength,
        locked,
        onRename,
    }: {
        readonly target: IdentityTarget
        readonly named: Identity & { readonly id: string; readonly name: string }
        readonly nameLabel: string
        readonly nameLength: number
        readonly locked: boolean
        readonly onRename: (name: string) => void
    }) => {
        const still = locked || identity.busy
        const rename = () =>
            askName(
                {
                    title: nameLabel,
                    value: named.name,
                    maxLength: nameLength,
                    yes: say('common_save'),
                    no: say('common_cancel'),
                },
                name => {
                    if (name !== named.name) onRename(name)
                }
            )
        return [
            <MenuRow
                key="image"
                icon={<ProjectMark project={named} server={connection} size={24} />}
                label={say('identity_change_image')}
                disabled={still}
                groups={identity.imageGroups(target, named)}
            />,
            <SettingsRow
                key="name"
                icon={<SolarIcon name="pen" color={theme.muted} size={22} />}
                label={nameLabel}
                value={named.name}
                {...(still ? {} : { onPress: rename })}
            />,
            <SettingsRow
                key="website"
                icon={<SolarIcon name="link" color={theme.muted} size={22} />}
                label={say('identity_website')}
                value={(named.websiteUrl ?? '').replace(/^https?:\/\//iu, '').replace(/\/$/u, '')}
                {...(still ? {} : { onPress: () => identity.askWebsite(target, named) })}
            />,
        ]
    }
}
