// cspell:ignore deepseek opencode
import anthropic from '@iconify-icons/logos/anthropic-icon'
import deepseek from '@iconify-icons/logos/deepseek-icon'
import google from '@iconify-icons/logos/google-icon'
import grok from '@iconify-icons/logos/grok-icon'
import kimi from '@iconify-icons/logos/kimi-icon-clean'
import meta from '@iconify-icons/logos/meta-icon'
import minimax from '@iconify-icons/logos/minimax-icon'
import mistral from '@iconify-icons/logos/mistral-ai-icon'
import ollama from '@iconify-icons/logos/ollama'
import openai from '@iconify-icons/logos/openai-icon'
import openrouter from '@iconify-icons/logos/openrouter-icon-mono'
import qwen from '@iconify-icons/logos/qwen-icon'
import vercel from '@iconify-icons/logos/vercel-icon'
import zai from '@iconify-icons/logos/z-ai'
import {
    modelMarkName,
    openCodeMark,
    type AssistantPickerConnection,
} from '@postdot/core/assistant-models'
import { Text, View } from 'react-native'
import { SvgXml } from 'react-native-svg'

import { useApp } from '../../lib/state'
import { fontFor, RADIUS } from '../../lib/theme'
import { SolarIcon } from '../Icon'

type Mark = typeof openai

const svg = ({ body, width = 256, height = 256 }: Pick<Mark, 'body' | 'width' | 'height'>) =>
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}">${body}</svg>`

/** The black parts of a mark take the ink of the theme, so they stay visible on dark. */
const inked = (icon: Mark, black?: string) =>
    svg({
        ...icon,
        body: (black ? icon.body.replaceAll(black, 'currentColor') : icon.body).replaceAll(
            '<path d=',
            '<path fill="currentColor" d='
        ),
    })

const marks = {
    anthropic: inked(anthropic, '#181818'),
    deepseek: svg(deepseek),
    google: svg(google),
    meta: svg(meta),
    mistral: inked(mistral),
    ollama: inked(ollama),
    openai: inked(openai),
    openrouter: inked(openrouter, '#03080a'),
    opencode: svg(openCodeMark),
    qwen: svg(qwen),
    minimax: svg(minimax),
    moonshotai: svg(kimi),
    'vercel-ai-gateway': inked(vercel),
    'x-ai': inked(grok),
    zai: svg(zai),
}

/** Who made the model, as in Studio. */
export function ModelMark({
    connection,
    model,
    size = 20,
    ink,
}: {
    readonly connection: AssistantPickerConnection | undefined
    readonly model: string | undefined
    readonly size?: number
    /** On a filled row. */
    readonly ink?: string
}) {
    const { theme } = useApp()
    const name = modelMarkName(connection, model)
    return name === undefined ? (
        <SolarIcon name="cpu" color={ink ?? theme.muted} size={size} />
    ) : (
        <SvgXml xml={marks[name]} width={size} height={size} color={ink ?? theme.ink} />
    )
}

export function FreeBadge({ on = false }: { /** On a filled row. */ readonly on?: boolean }) {
    const { say, theme, locale } = useApp()
    return (
        <View
            style={{
                paddingHorizontal: 6,
                paddingVertical: 2,
                borderRadius: RADIUS,
                backgroundColor: on ? `${theme.actionInk}26` : theme.recessed,
            }}>
            <Text
                style={{
                    color: on ? theme.actionInk : theme.muted,
                    fontFamily: fontFor(500, locale),
                    fontSize: 11,
                }}>
                {say('assistant_model_free')}
            </Text>
        </View>
    )
}
