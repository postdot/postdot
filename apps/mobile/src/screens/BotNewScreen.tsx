import type { PermissionLevel } from '@postdot/core/assistant-permissions'
import { botNames, proposedBotName } from '@postdot/core/bot-conversation'
import { botFaces, botsPerPersonDefault } from '@postdot/core/bots'
import { useRouter } from 'expo-router'
import { useState } from 'react'
import { View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'

import { BotPicture, DrawnFace } from '../components/bots/BotFace'
import {
    FacePicker,
    FreedomQuestion,
    Heading,
    IdentityFields,
    ProjectPicker,
} from '../components/bots/BotPickers'
import { useBots } from '../components/bots/use-bots'
import { FormBody, useSending } from '../components/FormBody'
import { ScreenHeader } from '../components/ScreenHeader'
import { EmptyState } from '../components/ui'
import { MobileApiError } from '../lib/api'
import { botLimitMessage, createBot, freeBotNames, newBotLabel, setBotPicture } from '../lib/bots'
import { queryCache, queryKeys } from '../lib/query-cache'
import { useApp } from '../lib/state'
import { useCachedQuery } from '../lib/use-query'

/** A face, a name, its projects, and one button: the rest is said in the conversation. */
export function BotNewScreen({ onClose }: { readonly onClose: () => void }) {
    const { say, theme, locale, connection, projectId, projects } = useApp()
    const router = useRouter()
    const list = useBots()
    const bots = list.data?.dots ?? []
    const names = say('dot_names_label')
    const free = useCachedQuery(connection === null ? null : queryKeys.botNames(), () =>
        freeBotNames(connection!, botNames(names))
    ).data
    const [chosenFace, setFace] = useState<string>()
    const [chosenName, setName] = useState<string>()
    const [chosenProjects, setProjects] = useState<'all' | readonly string[]>()
    const [purpose, setPurpose] = useState('')
    const [level, setLevel] = useState<PermissionLevel | null>(null)
    const [missing, setMissing] = useState(false)
    const [picture, setPicture] = useState<string | null>(null)
    const { busy, error, send } = useSending(caught =>
        caught instanceof MobileApiError && caught.code === 'dot_limit'
            ? botLimitMessage(say, list.data?.most)
            : say('dot_create_failed_label')
    )

    const face =
        chosenFace ??
        botFaces.find(name => bots.every(bot => bot.face !== name)) ??
        botFaces[bots.length % botFaces.length]!
    const name =
        chosenName ??
        proposedBotName(
            names,
            bots.map(bot => bot.name),
            free
        )
    const current = projects.find(({ id }) => id === projectId) ?? projects[0]
    const taking = chosenProjects ?? (current === undefined ? 'all' : [current.id])
    const own = picture === null ? null : { uri: `data:image/png;base64,${picture}` }
    const most = list.data?.most ?? botsPerPersonDefault

    const create = () => {
        if (level === null) return setMissing(true)
        void send(async () => {
            const bot = await createBot(connection!, {
                name: name.trim(),
                face,
                projects: taking,
                level,
                language: locale,
                purpose: purpose.trim() === '' ? null : purpose.trim(),
            })
            // A picture that cannot be used leaves the bot with the face that was drawn.
            if (picture !== null)
                await setBotPicture(connection!, bot.id, picture).catch(() => undefined)
            queryCache.invalidate(queryKeys.bots())
            queryCache.invalidate(queryKeys.botNames())
            if (list.data != null)
                queryCache.set(queryKeys.bots(), {
                    ...list.data,
                    dots: [...bots.filter(({ id }) => id !== bot.id), bot],
                })
            router.replace({ pathname: '/bots/[botId]', params: { botId: bot.id } })
        })
    }

    return (
        <SafeAreaView
            style={{ flex: 1, backgroundColor: theme.background }}
            edges={['top', 'left', 'right']}>
            <ScreenHeader title={newBotLabel(say)} onBack={onClose} />
            {bots.length >= most ? (
                <EmptyState icon="chat" title={botLimitMessage(say, most)} />
            ) : (
                <FormBody
                    error={missing && level === null ? say('dot_freedom_missing_label') : error}
                    busy={busy}
                    label={say('dot_create_button', { name: name.trim() })}
                    canSave={name.trim() === '' ? undefined : true}
                    onSave={create}>
                    <View style={{ width: '100%', maxWidth: 480, alignSelf: 'center', gap: 22 }}>
                        <View style={{ alignItems: 'center', gap: 16, paddingTop: 4 }}>
                            {own === null ? (
                                <DrawnFace face={face} size={104} />
                            ) : (
                                <BotPicture source={own} size={104} />
                            )}
                            <FacePicker
                                face={face}
                                picture={own}
                                onFace={next => {
                                    setPicture(null)
                                    setFace(next)
                                }}
                                onPicture={setPicture}
                            />
                        </View>
                        <IdentityFields
                            name={name}
                            purpose={purpose}
                            onName={setName}
                            onPurpose={setPurpose}
                        />
                        <View style={{ gap: 8 }}>
                            <Heading>{say('nav_projects')}</Heading>
                            <ProjectPicker
                                value={taking}
                                first={current?.id ?? null}
                                onChange={setProjects}
                            />
                        </View>
                        <View style={{ gap: 8 }}>
                            <Heading>{say('dot_freedom_label')}</Heading>
                            <FreedomQuestion level={level} onChange={setLevel} />
                        </View>
                    </View>
                </FormBody>
            )}
        </SafeAreaView>
    )
}
