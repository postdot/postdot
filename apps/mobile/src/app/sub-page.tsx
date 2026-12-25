import { Redirect, useLocalSearchParams } from 'expo-router'

import { SubPageScreen } from '../components/primitives/SubPage'

export default function SubPageRoute() {
    const { id } = useLocalSearchParams<{ id?: string }>()
    return id === undefined ? <Redirect href="/" /> : <SubPageScreen id={id} />
}
