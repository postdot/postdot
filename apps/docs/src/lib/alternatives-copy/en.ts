import {
    alternatives,
    comparisonDimensions,
    comparisonGroups,
    postdotComparison,
} from '../alternatives'
import type { AlternativesTexts } from './types'

const texts: AlternativesTexts = {
    groupTitles: comparisonGroups.map(group => group.title),
    dimensions: { ...comparisonDimensions },
    postdotTexts: Object.fromEntries(
        Object.entries(postdotComparison).map(([key, cell]) => [key, cell.text])
    ) as AlternativesTexts['postdotTexts'],
    alternatives: Object.fromEntries(
        alternatives.map(item => [
            item.slug,
            {
                angle: item.angle,
                summary: item.summary,
                postdotFit: [...item.postdotFit],
                otherFit: [...item.otherFit],
                values: Object.fromEntries(
                    Object.entries(item.values).map(([key, cells]) => [
                        key,
                        cells.map(cell => cell.text),
                    ])
                ) as AlternativesTexts['alternatives'][string]['values'],
            },
        ])
    ),
}

export default texts
