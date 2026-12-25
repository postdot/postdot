import * as Clipboard from 'expo-clipboard'
import { useState } from 'react'
import { Platform, Share, Text, View } from 'react-native'

import { useApp } from '../lib/state'
import { RADIUS } from '../lib/theme'
import { ActionButton } from './primitives/ActionButton'
import { ButtonGroup } from './primitives/ButtonGroup'

/**
 * Something secret the server shows once, to copy or to send where it is kept. It lives in the
 * component that asked for it and nowhere else.
 */
export function SecretBox({
    text,
    shown = text,
    columns = 1,
}: {
    readonly text: string
    /** The same, spaced so that somebody can read it out. */
    readonly shown?: string
    readonly columns?: 1 | 2
}) {
    const { say, theme } = useApp()
    const [copied, setCopied] = useState(false)
    const lines = shown.split('\n')
    return (
        <View style={{ gap: 12 }}>
            <View
                style={{
                    // Codes and keys are read from the left in every language.
                    direction: 'ltr',
                    flexDirection: 'row',
                    flexWrap: 'wrap',
                    rowGap: 8,
                    padding: 14,
                    borderRadius: RADIUS,
                    backgroundColor: theme.recessed,
                }}>
                {lines.map(line => (
                    <Text
                        key={line}
                        selectable
                        style={{
                            width: columns === 2 ? '50%' : '100%',
                            color: theme.ink,
                            fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
                            fontSize: 15,
                            lineHeight: 22,
                        }}>
                        {line}
                    </Text>
                ))}
            </View>
            <ButtonGroup>
                <ActionButton
                    variant="secondary"
                    icon={copied ? 'check' : 'copy'}
                    label={copied ? say('two_factor_copied') : say('common_copy')}
                    style={{ flex: 1 }}
                    onPress={() =>
                        void Clipboard.setStringAsync(text)
                            .then(() => setCopied(true))
                            .catch(() => undefined)
                    }
                />
                <ActionButton
                    variant="secondary"
                    icon="share"
                    label={say('manual_kit_share')}
                    style={{ flex: 1 }}
                    onPress={() => void Share.share({ message: text }).catch(() => undefined)}
                />
            </ButtonGroup>
        </View>
    )
}
