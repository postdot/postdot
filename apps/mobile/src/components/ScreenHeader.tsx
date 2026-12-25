import { Pressable, Text, View } from 'react-native'

import { useApp } from '../lib/state'
import { fontFor, RADIUS } from '../lib/theme'
import { SolarIcon, type IconName } from './Icon'
import { Menu } from './primitives/Menu'
import type { MenuProps } from './primitives/menu-types'

/** The title of a page opened from another one, with the way back. */
export function ScreenHeader({
    title,
    onBack,
    action,
}: {
    readonly title: string
    readonly onBack: () => void
    /** The one thing this page makes. */
    readonly action?:
        | {
              readonly icon: IconName
              readonly label: string
              readonly onPress: () => void
              readonly groups?: undefined
          }
        | {
              readonly icon: IconName
              readonly label: string
              /** When it makes several things. */
              readonly groups: MenuProps['groups']
          }
}) {
    const { t, theme, locale, rtl } = useApp()
    return (
        <View
            style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 8,
                paddingHorizontal: 12,
                paddingVertical: 6,
            }}>
            <Pressable
                accessibilityRole="button"
                accessibilityLabel={t('common_close')}
                onPress={onBack}
                hitSlop={6}
                style={({ pressed }) => ({
                    width: 48,
                    height: 48,
                    alignItems: 'center',
                    justifyContent: 'center',
                    borderRadius: RADIUS,
                    opacity: pressed ? 0.6 : 1,
                })}>
                <SolarIcon
                    name={rtl ? 'chevronRight' : 'chevronLeft'}
                    color={theme.ink}
                    size={24}
                />
            </Pressable>
            <Text
                accessibilityRole="header"
                numberOfLines={2}
                style={{
                    flex: 1,
                    color: theme.ink,
                    fontFamily: fontFor(600, locale),
                    fontSize: title.length > 26 ? 17 : 20,
                }}>
                {title}
            </Text>
            {action === undefined ? null : action.groups !== undefined ? (
                <Menu
                    label={action.label}
                    groups={action.groups}
                    style={{
                        width: 48,
                        height: 48,
                        alignItems: 'center',
                        justifyContent: 'center',
                    }}>
                    <SolarIcon name={action.icon} color={theme.ink} size={24} />
                </Menu>
            ) : (
                <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={action.label}
                    onPress={action.onPress}
                    hitSlop={6}
                    style={({ pressed }) => ({
                        width: 48,
                        height: 48,
                        alignItems: 'center',
                        justifyContent: 'center',
                        borderRadius: RADIUS,
                        opacity: pressed ? 0.6 : 1,
                    })}>
                    <SolarIcon name={action.icon} color={theme.ink} size={24} />
                </Pressable>
            )}
        </View>
    )
}
