import { useState } from 'react'

import { askBefore, askName } from '../../lib/ask'
import { queryCache, queryKeys } from '../../lib/query-cache'
import { useApp } from '../../lib/state'
import { useCachedQuery } from '../../lib/use-query'
import {
    changeClient,
    createClient,
    deleteClient,
    listClients,
    type ClientOfWorkspace,
} from '../../lib/workspaces'
import { ProjectMark } from '../brand/ProjectMark'
import { SolarIcon } from '../Icon'
import { GroupedSection } from '../primitives/GroupedSection'
import { MenuRow } from '../primitives/MenuRow'
import { SettingsRow } from '../primitives/SettingsRow'
import { Block } from '../project/Block'
import { useChange } from '../project/use-project-change'
import { showToast } from '../Toast'
import { ErrorBanner } from '../ui'
import { ClientColorSheet, ClientLinksSheet } from './ClientSheets'

/** Whom the projects of a workspace are for. */
export function ClientsBlock({ workspaceId }: { readonly workspaceId: string }) {
    const { say, theme, client } = useApp()
    const query = useCachedQuery(
        client === null ? null : queryKeys.workspaceClients(workspaceId),
        () => listClients(client!, workspaceId)
    )
    const { busy, change } = useChange(() => {
        queryCache.invalidate(queryKeys.workspaces())
        queryCache.invalidate(queryKeys.projectsHome())
    })
    const [opened, setOpened] = useState<{
        readonly kind: 'color' | 'links'
        readonly of: ClientOfWorkspace
    } | null>(null)
    if (client === null) return null
    const server = client

    const save = (work: () => Promise<void>) =>
        void change(async () => {
            await work()
            showToast(say('clients_saved'))
        })
    const askForName = (title: string, value: string, onName: (name: string) => void) =>
        askName(
            {
                title,
                value,
                placeholder: say('clients_name_placeholder'),
                maxLength: 120,
                yes: say('common_save'),
                no: say('common_cancel'),
            },
            onName
        )
    const row = (one: ClientOfWorkspace) => (
        <MenuRow
            key={one.id}
            actions
            icon={<ProjectMark project={one} hue={one.color} server={null} size={24} />}
            label={one.name}
            disabled={busy}
            groups={[
                [
                    {
                        id: 'links',
                        icon: 'share',
                        label: say('share_links_title'),
                        onPress: () => setOpened({ kind: 'links', of: one }),
                    },
                    {
                        id: 'rename',
                        icon: 'pen',
                        label: say('clients_name_placeholder'),
                        onPress: () =>
                            askForName(say('clients_name_placeholder'), one.name, name => {
                                if (name !== one.name)
                                    save(() => changeClient(server, workspaceId, one.id, { name }))
                            }),
                    },
                    {
                        id: 'color',
                        icon: 'palette',
                        label: say('clients_color_label'),
                        onPress: () => setOpened({ kind: 'color', of: one }),
                    },
                ],
                [
                    {
                        id: 'delete',
                        icon: 'trash',
                        destructive: true,
                        label: say('clients_delete_action'),
                        onPress: () =>
                            askBefore(
                                {
                                    title: say('clients_delete_title'),
                                    detail: `${one.name}\n\n${say('clients_delete_description')}`,
                                    yes: say('clients_delete_action'),
                                    no: say('common_cancel'),
                                },
                                () =>
                                    void change(async () => {
                                        await deleteClient(server, workspaceId, one.id)
                                        showToast(say('clients_deleted'))
                                    })
                            ),
                    },
                ],
            ]}
        />
    )

    return (
        <>
            {query.data === undefined && query.error !== null ? (
                <ErrorBanner
                    message={say('common_list_error_message')}
                    onRetry={() => void query.refresh()}
                />
            ) : null}
            <Block note={say('clients_description')}>
                <GroupedSection title={say('clients_title')}>
                    {(query.data ?? []).map(row)}
                    <SettingsRow
                        icon={<SolarIcon name="plus" color={theme.muted} size={22} />}
                        label={say('clients_add')}
                        showChevron={false}
                        disabled={busy || query.data === undefined}
                        onPress={() =>
                            askForName(say('clients_add'), '', name =>
                                save(() => createClient(server, workspaceId, name))
                            )
                        }
                    />
                </GroupedSection>
            </Block>
            {opened?.kind === 'color' ? (
                <ClientColorSheet
                    client={opened.of}
                    onClose={() => setOpened(null)}
                    onChoose={color => {
                        setOpened(null)
                        if (color !== opened.of.color)
                            save(() => changeClient(server, workspaceId, opened.of.id, { color }))
                    }}
                />
            ) : null}
            {opened?.kind === 'links' ? (
                <ClientLinksSheet
                    workspaceId={workspaceId}
                    of={opened.of}
                    onClose={() => setOpened(null)}
                />
            ) : null}
        </>
    )
}
