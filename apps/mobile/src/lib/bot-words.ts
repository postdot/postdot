import type { Say } from './studio-messages'

/** One message holds the word, alone and for several. */
export function botWords(say: Say): { readonly bot: string; readonly bots: string } {
    const [bot = '', bots = bot] = say('dot_word_label').split(/[,،]\s*/u)
    return { bot, bots }
}
