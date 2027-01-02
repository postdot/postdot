import { showToast } from '../components/Toast'
import { isAuthenticationError } from './api'
import { askName } from './ask'
import {
    changeSource,
    removedSources,
    sourceRefusal,
    type NewSource,
    type ProjectSource,
} from './project-sources'
import { useApp } from './state'

const one = (source: Pick<ProjectSource, 'id'>, what = '') =>
    `/${encodeURIComponent(source.id)}${what}`

/** What a person does to the sources of a project. Each says whether it was done. */
export function useSourceActions(projectId: string) {
    const { say, t, connection, expireSession } = useApp()
    async function change(
        method: Parameters<typeof changeSource>[2],
        path?: string,
        body?: unknown
    ): Promise<boolean> {
        if (connection === null) return false
        try {
            await changeSource(connection, projectId, method, path, body)
            return true
        } catch (caught) {
            if (isAuthenticationError(caught)) void expireSession()
            else showToast(say(sourceRefusal(caught)))
            return false
        }
    }
    return {
        add: (source: NewSource) => change('POST', '', source),
        read: (source: ProjectSource) => change('POST', one(source, '/refresh')),
        write: (source: ProjectSource, text: string) => change('PATCH', one(source), { text }),
        setOurs: (source: Pick<ProjectSource, 'id'>, ours: boolean) =>
            change('PUT', one(source, '/ours'), { ours }),
        rename: (source: ProjectSource) =>
            askName(
                {
                    title: say('project_tags_rename'),
                    value: source.name,
                    maxLength: 160,
                    yes: say('common_save'),
                    no: t('common_cancel'),
                },
                name => {
                    if (name !== source.name) void change('PATCH', one(source), { name })
                }
            ),
        /** At once, without a question: its line keeps the way back for a moment. */
        async remove(source: ProjectSource): Promise<boolean> {
            if (!(await change('DELETE', one(source)))) return false
            removedSources.add(projectId, source)
            return true
        },
        async restore(source: ProjectSource): Promise<void> {
            await change('POST', one(source, '/restore'))
            removedSources.drop(source.id)
        },
    }
}
