import {
    BasicAlertDialog,
    Column,
    Host,
    OutlinedTextField,
    Row,
    Shape,
    Surface,
    Text,
    TextButton,
    useNativeState,
} from '@expo/ui/jetpack-compose'
import { fillMaxWidth, padding } from '@expo/ui/jetpack-compose/modifiers'
import { useState, useSyncExternalStore } from 'react'

import { askedNow, closeQuestion, onAsk, type Asked } from '../lib/ask'
import { useApp } from '../lib/state'
import { fontFor, RADIUS } from '../lib/theme'

/** The corner of the app: Android's own dialog cannot give up its large one. */
const CORNER = Shape.RoundedCorner({
    cornerRadii: { topStart: RADIUS, topEnd: RADIUS, bottomStart: RADIUS, bottomEnd: RADIUS },
})

/** Shows what `askBefore` and `askName` ask, over whatever is open. */
export function AskHost() {
    const asked = useSyncExternalStore(onAsk, askedNow)
    // A question after another one begins with its own words.
    return asked === null ? null : <Dialog key={`${asked.kind} ${asked.title}`} asked={asked} />
}

function Dialog({ asked }: { readonly asked: Asked }) {
    const { theme, dark, locale, rtl } = useApp()
    const start = asked.kind === 'name' ? asked.value : ''
    const typed = useNativeState(start)
    const selection = useNativeState({ start: 0, end: start.length })
    const [validationError, setValidationError] = useState<string | null>(null)
    const words = (text: string, weight: 400 | 500 | 600, size: number, color?: string) => (
        <Text
            {...(color === undefined ? {} : { color })}
            style={{ fontFamily: fontFor(weight, locale), fontSize: size }}>
            {text}
        </Text>
    )
    function agree() {
        if (asked.kind === 'name') {
            const value = typed.get().trim().slice(0, asked.maxLength)
            if (value === '' && asked.allowEmpty !== true) {
                closeQuestion()
                return
            }
            const problem = asked.validate?.(value) ?? null
            if (problem !== null) {
                setValidationError(problem)
                return
            }
            closeQuestion()
            asked.onName(value)
            return
        }
        closeQuestion()
        asked.onYes()
    }
    const loses = asked.kind === 'confirm' && asked.destructive
    const supporting = validationError ?? (asked.kind === 'name' ? asked.detail : undefined)
    return (
        <Host
            colorScheme={dark ? 'dark' : 'light'}
            layoutDirection={rtl ? 'rightToLeft' : 'leftToRight'}
            style={{ position: 'absolute', width: 0, height: 0 }}>
            <BasicAlertDialog onDismissRequest={closeQuestion}>
                <Surface color={dark ? theme.recessed : theme.surface} shape={CORNER}>
                    <Column
                        verticalArrangement={{ spacedBy: 12 }}
                        modifiers={[fillMaxWidth(), padding(20, 20, 12, 12)]}>
                        {words(asked.title, 600, 18, theme.ink)}
                        {asked.kind === 'name' ? (
                            <OutlinedTextField
                                shape={CORNER}
                                modifiers={[fillMaxWidth()]}
                                autoFocus
                                singleLine
                                isError={validationError !== null}
                                maxLength={asked.maxLength}
                                value={typed}
                                selection={selection}
                                onValueChange={() => {
                                    if (validationError !== null) setValidationError(null)
                                }}
                                textStyle={{ fontFamily: fontFor(400, locale), fontSize: 16 }}
                                keyboardOptions={{
                                    imeAction: 'done',
                                    keyboardType:
                                        asked.keyboardType === 'url'
                                            ? 'uri'
                                            : (asked.keyboardType ?? 'text'),
                                    capitalization:
                                        asked.keyboardType === 'url' ? 'none' : 'sentences',
                                }}
                                keyboardActions={{ onDone: agree }}
                                colors={{
                                    focusedTextColor: theme.ink,
                                    unfocusedTextColor: theme.ink,
                                    focusedIndicatorColor: theme.ink,
                                    unfocusedIndicatorColor: theme.border,
                                    errorIndicatorColor: theme.danger,
                                    errorSupportingTextColor: theme.danger,
                                    focusedSupportingTextColor: theme.muted,
                                    unfocusedSupportingTextColor: theme.muted,
                                    cursorColor: theme.accent,
                                }}>
                                {asked.placeholder === undefined ? null : (
                                    <OutlinedTextField.Placeholder>
                                        {words(asked.placeholder, 400, 16, theme.muted)}
                                    </OutlinedTextField.Placeholder>
                                )}
                                {supporting === undefined ? null : (
                                    <OutlinedTextField.SupportingText>
                                        {words(
                                            supporting,
                                            400,
                                            13,
                                            validationError !== null ? theme.danger : theme.muted
                                        )}
                                    </OutlinedTextField.SupportingText>
                                )}
                            </OutlinedTextField>
                        ) : asked.detail === undefined ? null : (
                            words(asked.detail, 400, 15, theme.muted)
                        )}
                        <Row horizontalArrangement="end" modifiers={[fillMaxWidth()]}>
                            <TextButton
                                shape={CORNER}
                                onClick={closeQuestion}
                                colors={{ contentColor: theme.muted }}>
                                {words(asked.no, 500, 15)}
                            </TextButton>
                            <TextButton
                                shape={CORNER}
                                onClick={agree}
                                colors={{ contentColor: loses ? theme.danger : theme.ink }}>
                                {words(asked.yes, 600, 15)}
                            </TextButton>
                        </Row>
                    </Column>
                </Surface>
            </BasicAlertDialog>
        </Host>
    )
}
