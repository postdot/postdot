import { ActivityIndicator, Linking, Text, View } from 'react-native'

import { sourceState, type ProjectSource } from '../../lib/project-sources'
import { useApp } from '../../lib/state'
import { fontFor } from '../../lib/theme'
import { useSourceActions } from '../../lib/use-source-actions'
import { SolarIcon } from '../Icon'
import { Menu } from '../primitives/Menu'

/** How a source is, in one or two sentences. Only what failed is red. */
export function SourceStateLine({
    source,
    timeZone,
}: {
    readonly source: ProjectSource
    readonly timeZone: string
}) {
    const { say, theme, locale } = useApp()
    const { busy, problem, text } = sourceState(source, say, locale, timeZone)
    const words = {
        color: theme.muted,
        fontFamily: fontFor(400, locale),
        fontSize: 14,
        lineHeight: 20,
    }
    if (problem === null && text === '') return null
    return (
        <View
            accessibilityLiveRegion={busy ? 'polite' : 'none'}
            style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 8 }}>
            {busy ? (
                <ActivityIndicator size={14} color={theme.muted} style={{ marginTop: 3 }} />
            ) : null}
            <Text style={{ ...words, flexShrink: 1 }}>
                {problem === null ? null : (
                    <Text style={{ color: theme.danger, fontFamily: fontFor(500, locale) }}>
                        {`${problem} `}
                    </Text>
                )}
                {text}
            </Text>
        </View>
    )
}

/** What can be done with a source, held to its line or to its page. */
export function SourceMenu({
    projectId,
    source,
    canManage,
    onGone,
}: {
    readonly projectId: string
    readonly source: ProjectSource
    readonly canManage: boolean
    /** Once it is removed, for the page that showed it. */
    readonly onGone?: () => void
}) {
    const { say, theme } = useApp()
    const { read, rename, remove } = useSourceActions(projectId)
    const { address, kind, name } = source
    if (!canManage && address === null) return null
    return (
        <Menu
            label={`${say('performance_more_actions')}, ${name}`}
            groups={[
                [
                    ...(canManage && address !== null
                        ? [
                              {
                                  id: 'read',
                                  icon: 'restart' as const,
                                  label: say('source_read_again_button'),
                                  disabled: source.state === 'reading',
                                  onPress: () => void read(source),
                              },
                          ]
                        : []),
                    ...(canManage
                        ? [
                              {
                                  id: 'rename',
                                  icon: 'pen' as const,
                                  label: say('project_tags_rename'),
                                  onPress: () => rename(source),
                              },
                          ]
                        : []),
                    ...(address === null
                        ? []
                        : [
                              {
                                  id: 'open',
                                  icon: 'arrowOut' as const,
                                  label:
                                      kind === 'repository'
                                          ? say('source_open_repository_button')
                                          : say('source_open_site_button'),
                                  onPress: () =>
                                      void Linking.openURL(address).catch(() => undefined),
                              },
                          ]),
                    ...(canManage
                        ? [
                              {
                                  id: 'remove',
                                  icon: 'trash' as const,
                                  destructive: true,
                                  label: say('common_remove'),
                                  onPress: () =>
                                      void remove(source).then(done => done && onGone?.()),
                              },
                          ]
                        : []),
                ],
            ]}
            style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
            <SolarIcon name="dots" color={theme.muted} size={22} />
        </Menu>
    )
}
