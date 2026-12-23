// Written by scripts/mobile-editor-fonts.ts.

/** The files of each face of the image editor by its id: Latin, more Latin, Arabic. None at all means a face of the phone. */
export const fontFiles: Readonly<Record<string, readonly (readonly number[])[]>> = {
    grotesk: [
        [
            require('../../../assets/fonts/host-grotesk-400.ttf'),
            require('../../../assets/fonts/host-grotesk-500.ttf'),
            require('../../../assets/fonts/host-grotesk-600.ttf'),
            require('../../../assets/fonts/host-grotesk-700.ttf'),
        ],
        [],
        [],
    ],
    inter: [
        [
            require('../../../assets/fonts/editor/inter-latin-400-normal.ttf'),
            require('../../../assets/fonts/editor/inter-latin-700-normal.ttf'),
            require('../../../assets/fonts/editor/inter-latin-900-normal.ttf'),
        ],
        [
            require('../../../assets/fonts/editor/inter-latin-ext-400-normal.ttf'),
            require('../../../assets/fonts/editor/inter-latin-ext-700-normal.ttf'),
            require('../../../assets/fonts/editor/inter-latin-ext-900-normal.ttf'),
        ],
        [],
    ],
    poppins: [
        [
            require('../../../assets/fonts/editor/poppins-latin-400-normal.ttf'),
            require('../../../assets/fonts/editor/poppins-latin-600-normal.ttf'),
            require('../../../assets/fonts/editor/poppins-latin-700-normal.ttf'),
            require('../../../assets/fonts/editor/poppins-latin-800-normal.ttf'),
        ],
        [
            require('../../../assets/fonts/editor/poppins-latin-ext-400-normal.ttf'),
            require('../../../assets/fonts/editor/poppins-latin-ext-600-normal.ttf'),
            require('../../../assets/fonts/editor/poppins-latin-ext-700-normal.ttf'),
            require('../../../assets/fonts/editor/poppins-latin-ext-800-normal.ttf'),
        ],
        [],
    ],
    montserrat: [
        [
            require('../../../assets/fonts/editor/montserrat-latin-400-normal.ttf'),
            require('../../../assets/fonts/editor/montserrat-latin-700-normal.ttf'),
            require('../../../assets/fonts/editor/montserrat-latin-900-normal.ttf'),
        ],
        [
            require('../../../assets/fonts/editor/montserrat-latin-ext-400-normal.ttf'),
            require('../../../assets/fonts/editor/montserrat-latin-ext-700-normal.ttf'),
            require('../../../assets/fonts/editor/montserrat-latin-ext-900-normal.ttf'),
        ],
        [],
    ],
    'dm-sans': [
        [
            require('../../../assets/fonts/editor/dm-sans-latin-400-normal.ttf'),
            require('../../../assets/fonts/editor/dm-sans-latin-700-normal.ttf'),
            require('../../../assets/fonts/editor/dm-sans-latin-900-normal.ttf'),
        ],
        [
            require('../../../assets/fonts/editor/dm-sans-latin-ext-400-normal.ttf'),
            require('../../../assets/fonts/editor/dm-sans-latin-ext-700-normal.ttf'),
            require('../../../assets/fonts/editor/dm-sans-latin-ext-900-normal.ttf'),
        ],
        [],
    ],
    manrope: [
        [
            require('../../../assets/fonts/editor/manrope-latin-400-normal.ttf'),
            require('../../../assets/fonts/editor/manrope-latin-700-normal.ttf'),
            require('../../../assets/fonts/editor/manrope-latin-800-normal.ttf'),
        ],
        [
            require('../../../assets/fonts/editor/manrope-latin-ext-400-normal.ttf'),
            require('../../../assets/fonts/editor/manrope-latin-ext-700-normal.ttf'),
            require('../../../assets/fonts/editor/manrope-latin-ext-800-normal.ttf'),
        ],
        [],
    ],
    outfit: [
        [
            require('../../../assets/fonts/editor/outfit-latin-400-normal.ttf'),
            require('../../../assets/fonts/editor/outfit-latin-700-normal.ttf'),
            require('../../../assets/fonts/editor/outfit-latin-900-normal.ttf'),
        ],
        [
            require('../../../assets/fonts/editor/outfit-latin-ext-400-normal.ttf'),
            require('../../../assets/fonts/editor/outfit-latin-ext-700-normal.ttf'),
            require('../../../assets/fonts/editor/outfit-latin-ext-900-normal.ttf'),
        ],
        [],
    ],
    'space-grotesk': [
        [
            require('../../../assets/fonts/editor/space-grotesk-latin-400-normal.ttf'),
            require('../../../assets/fonts/editor/space-grotesk-latin-700-normal.ttf'),
        ],
        [
            require('../../../assets/fonts/editor/space-grotesk-latin-ext-400-normal.ttf'),
            require('../../../assets/fonts/editor/space-grotesk-latin-ext-700-normal.ttf'),
        ],
        [],
    ],
    nunito: [
        [
            require('../../../assets/fonts/editor/nunito-latin-400-normal.ttf'),
            require('../../../assets/fonts/editor/nunito-latin-700-normal.ttf'),
            require('../../../assets/fonts/editor/nunito-latin-900-normal.ttf'),
        ],
        [
            require('../../../assets/fonts/editor/nunito-latin-ext-400-normal.ttf'),
            require('../../../assets/fonts/editor/nunito-latin-ext-700-normal.ttf'),
            require('../../../assets/fonts/editor/nunito-latin-ext-900-normal.ttf'),
        ],
        [],
    ],
    bricolage: [
        [
            require('../../../assets/fonts/editor/bricolage-grotesque-latin-400-normal.ttf'),
            require('../../../assets/fonts/editor/bricolage-grotesque-latin-700-normal.ttf'),
            require('../../../assets/fonts/editor/bricolage-grotesque-latin-800-normal.ttf'),
        ],
        [
            require('../../../assets/fonts/editor/bricolage-grotesque-latin-ext-400-normal.ttf'),
            require('../../../assets/fonts/editor/bricolage-grotesque-latin-ext-700-normal.ttf'),
            require('../../../assets/fonts/editor/bricolage-grotesque-latin-ext-800-normal.ttf'),
        ],
        [],
    ],
    archivo: [
        [
            require('../../../assets/fonts/editor/archivo-latin-400-normal.ttf'),
            require('../../../assets/fonts/editor/archivo-latin-700-normal.ttf'),
            require('../../../assets/fonts/editor/archivo-latin-900-normal.ttf'),
        ],
        [
            require('../../../assets/fonts/editor/archivo-latin-ext-400-normal.ttf'),
            require('../../../assets/fonts/editor/archivo-latin-ext-700-normal.ttf'),
            require('../../../assets/fonts/editor/archivo-latin-ext-900-normal.ttf'),
        ],
        [],
    ],
    system: [[], [], []],
    playfair: [
        [
            require('../../../assets/fonts/editor/playfair-display-latin-400-normal.ttf'),
            require('../../../assets/fonts/editor/playfair-display-latin-700-normal.ttf'),
            require('../../../assets/fonts/editor/playfair-display-latin-900-normal.ttf'),
        ],
        [
            require('../../../assets/fonts/editor/playfair-display-latin-ext-400-normal.ttf'),
            require('../../../assets/fonts/editor/playfair-display-latin-ext-700-normal.ttf'),
            require('../../../assets/fonts/editor/playfair-display-latin-ext-900-normal.ttf'),
        ],
        [],
    ],
    lora: [
        [
            require('../../../assets/fonts/editor/lora-latin-400-normal.ttf'),
            require('../../../assets/fonts/editor/lora-latin-700-normal.ttf'),
        ],
        [
            require('../../../assets/fonts/editor/lora-latin-ext-400-normal.ttf'),
            require('../../../assets/fonts/editor/lora-latin-ext-700-normal.ttf'),
        ],
        [],
    ],
    fraunces: [
        [
            require('../../../assets/fonts/editor/fraunces-latin-400-normal.ttf'),
            require('../../../assets/fonts/editor/fraunces-latin-700-normal.ttf'),
            require('../../../assets/fonts/editor/fraunces-latin-900-normal.ttf'),
        ],
        [
            require('../../../assets/fonts/editor/fraunces-latin-ext-400-normal.ttf'),
            require('../../../assets/fonts/editor/fraunces-latin-ext-700-normal.ttf'),
            require('../../../assets/fonts/editor/fraunces-latin-ext-900-normal.ttf'),
        ],
        [],
    ],
    'dm-serif': [
        [require('../../../assets/fonts/editor/dm-serif-display-latin-400-normal.ttf')],
        [require('../../../assets/fonts/editor/dm-serif-display-latin-ext-400-normal.ttf')],
        [],
    ],
    abril: [
        [require('../../../assets/fonts/editor/abril-fatface-latin-400-normal.ttf')],
        [require('../../../assets/fonts/editor/abril-fatface-latin-ext-400-normal.ttf')],
        [],
    ],
    serif: [[], [], []],
    poster: [
        [require('../../../assets/fonts/editor/anton-latin.ttf')],
        [require('../../../assets/fonts/editor/anton-latin-ext.ttf')],
        [],
    ],
    bebas: [
        [require('../../../assets/fonts/editor/bebas-neue-latin-400-normal.ttf')],
        [require('../../../assets/fonts/editor/bebas-neue-latin-ext-400-normal.ttf')],
        [],
    ],
    oswald: [
        [
            require('../../../assets/fonts/editor/oswald-latin-400-normal.ttf'),
            require('../../../assets/fonts/editor/oswald-latin-700-normal.ttf'),
        ],
        [
            require('../../../assets/fonts/editor/oswald-latin-ext-400-normal.ttf'),
            require('../../../assets/fonts/editor/oswald-latin-ext-700-normal.ttf'),
        ],
        [],
    ],
    'archivo-black': [
        [require('../../../assets/fonts/editor/archivo-black-latin-400-normal.ttf')],
        [require('../../../assets/fonts/editor/archivo-black-latin-ext-400-normal.ttf')],
        [],
    ],
    bangers: [
        [require('../../../assets/fonts/editor/bangers-latin-400-normal.ttf')],
        [require('../../../assets/fonts/editor/bangers-latin-ext-400-normal.ttf')],
        [],
    ],
    caveat: [
        [
            require('../../../assets/fonts/editor/caveat-latin-400-normal.ttf'),
            require('../../../assets/fonts/editor/caveat-latin-700-normal.ttf'),
        ],
        [
            require('../../../assets/fonts/editor/caveat-latin-ext-400-normal.ttf'),
            require('../../../assets/fonts/editor/caveat-latin-ext-700-normal.ttf'),
        ],
        [],
    ],
    dancing: [
        [
            require('../../../assets/fonts/editor/dancing-script-latin-400-normal.ttf'),
            require('../../../assets/fonts/editor/dancing-script-latin-700-normal.ttf'),
        ],
        [
            require('../../../assets/fonts/editor/dancing-script-latin-ext-400-normal.ttf'),
            require('../../../assets/fonts/editor/dancing-script-latin-ext-700-normal.ttf'),
        ],
        [],
    ],
    pacifico: [
        [require('../../../assets/fonts/editor/pacifico-latin-400-normal.ttf')],
        [require('../../../assets/fonts/editor/pacifico-latin-ext-400-normal.ttf')],
        [],
    ],
    marker: [
        [require('../../../assets/fonts/editor/permanent-marker-latin-400-normal.ttf')],
        [],
        [],
    ],
    jetbrains: [
        [
            require('../../../assets/fonts/editor/jetbrains-mono-latin-400-normal.ttf'),
            require('../../../assets/fonts/editor/jetbrains-mono-latin-700-normal.ttf'),
            require('../../../assets/fonts/editor/jetbrains-mono-latin-800-normal.ttf'),
        ],
        [
            require('../../../assets/fonts/editor/jetbrains-mono-latin-ext-400-normal.ttf'),
            require('../../../assets/fonts/editor/jetbrains-mono-latin-ext-700-normal.ttf'),
            require('../../../assets/fonts/editor/jetbrains-mono-latin-ext-800-normal.ttf'),
        ],
        [],
    ],
    mono: [[], [], []],
    arabic: [
        [
            require('../../../assets/fonts/noto-sans-arabic-400.ttf'),
            require('../../../assets/fonts/noto-sans-arabic-500.ttf'),
            require('../../../assets/fonts/noto-sans-arabic-600.ttf'),
            require('../../../assets/fonts/noto-sans-arabic-700.ttf'),
        ],
        [],
        [],
    ],
    persian: [
        [
            require('../../../assets/fonts/vazirmatn-400.ttf'),
            require('../../../assets/fonts/vazirmatn-500.ttf'),
            require('../../../assets/fonts/vazirmatn-600.ttf'),
            require('../../../assets/fonts/vazirmatn-700.ttf'),
        ],
        [],
        [],
    ],
    cairo: [
        [
            require('../../../assets/fonts/editor/cairo-latin-400-normal.ttf'),
            require('../../../assets/fonts/editor/cairo-latin-700-normal.ttf'),
            require('../../../assets/fonts/editor/cairo-latin-900-normal.ttf'),
        ],
        [
            require('../../../assets/fonts/editor/cairo-latin-ext-400-normal.ttf'),
            require('../../../assets/fonts/editor/cairo-latin-ext-700-normal.ttf'),
            require('../../../assets/fonts/editor/cairo-latin-ext-900-normal.ttf'),
        ],
        [
            require('../../../assets/fonts/editor/cairo-arabic-400-normal.ttf'),
            require('../../../assets/fonts/editor/cairo-arabic-700-normal.ttf'),
            require('../../../assets/fonts/editor/cairo-arabic-900-normal.ttf'),
        ],
    ],
    reem: [
        [
            require('../../../assets/fonts/editor/reem-kufi-latin-400-normal.ttf'),
            require('../../../assets/fonts/editor/reem-kufi-latin-700-normal.ttf'),
        ],
        [
            require('../../../assets/fonts/editor/reem-kufi-latin-ext-400-normal.ttf'),
            require('../../../assets/fonts/editor/reem-kufi-latin-ext-700-normal.ttf'),
        ],
        [
            require('../../../assets/fonts/editor/reem-kufi-arabic-400-normal.ttf'),
            require('../../../assets/fonts/editor/reem-kufi-arabic-700-normal.ttf'),
        ],
    ],
    amiri: [
        [
            require('../../../assets/fonts/editor/amiri-latin-400-normal.ttf'),
            require('../../../assets/fonts/editor/amiri-latin-700-normal.ttf'),
        ],
        [
            require('../../../assets/fonts/editor/amiri-latin-ext-400-normal.ttf'),
            require('../../../assets/fonts/editor/amiri-latin-ext-700-normal.ttf'),
        ],
        [
            require('../../../assets/fonts/editor/amiri-arabic-400-normal.ttf'),
            require('../../../assets/fonts/editor/amiri-arabic-700-normal.ttf'),
        ],
    ],
    lalezar: [
        [require('../../../assets/fonts/editor/lalezar-latin-400-normal.ttf')],
        [require('../../../assets/fonts/editor/lalezar-latin-ext-400-normal.ttf')],
        [require('../../../assets/fonts/editor/lalezar-arabic-400-normal.ttf')],
    ],
}

/** The weights of each face that the phone draws. */
export const faceWeights: Readonly<Record<string, readonly number[]>> = {
    grotesk: [400, 500, 600, 700],
    inter: [400, 700, 900],
    poppins: [400, 600, 700, 800],
    montserrat: [400, 700, 900],
    'dm-sans': [400, 700, 900],
    manrope: [400, 700, 800],
    outfit: [400, 700, 900],
    'space-grotesk': [400, 700],
    nunito: [400, 700, 900],
    bricolage: [400, 700, 800],
    archivo: [400, 700, 900],
    system: [400, 700],
    playfair: [400, 700, 900],
    lora: [400, 700],
    fraunces: [400, 700, 900],
    'dm-serif': [400],
    abril: [400],
    serif: [400, 700],
    poster: [400],
    bebas: [400],
    oswald: [400, 700],
    'archivo-black': [400],
    bangers: [400],
    caveat: [400, 700],
    dancing: [400, 700],
    pacifico: [400],
    marker: [400],
    jetbrains: [400, 700, 800],
    mono: [400, 700],
    arabic: [400, 500, 600, 700],
    persian: [400, 500, 600, 700],
    cairo: [400, 700, 900],
    reem: [400, 700],
    amiri: [400, 700],
    lalezar: [400],
}
