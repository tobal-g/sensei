// What Shisho asks the AI for.
import type { Card, ChatTurn, Explanation, Query } from '../types';
import type { Connection } from '../providers';
import { readSpelling, type Piece } from '../spelling';
import { withoutBold, withoutEmoji } from '../emoji';
import { write } from './ai';
import { AiProblem } from './ai/problem';
import { SPELL_SYSTEM, cardPrompt, chatSystem, parseCard, systemFor } from './prompts';

export async function explain(ai: Connection, card: Card, query: Query, signal: AbortSignal, onPart: (e: Explanation) => void): Promise<Explanation> {
  const isCheck = card.kind === 'phrase' && query.mine;
  for (let attempt = 1; ; attempt++) {
    const text = await write(ai, {
      system: systemFor(card, query), messages: [{ role: 'user', content: cardPrompt(card, query) }],
      // A sentence has every word to check, and a wrong correction is worse than a slow one.
      effort: card.kind === 'phrase' ? 'medium' : 'low',
    }, signal, (soFar) => onPart(parseCard(soFar, card, query)));
    // Only a line that has ended counts for some of the labels, and now the last one has.
    const explanation = parseCard(`${text}\n`, card, query);
    // Saying that something is wrong without saying what helps nobody.
    if (isCheck ? explanation.check === 'right' || explanation.fixed : explanation.insight || explanation.meaning || explanation.translation) return explanation;
    if (!isCheck || attempt === 2) throw new AiProblem('The answer did not make sense. Try again, or choose another model in the settings.');
  }
}

export async function chat(ai: Connection, card: Card, query: Query, explanation: Explanation | undefined, turns: ChatTurn[], signal: AbortSignal, onText: (text: string) => void): Promise<string> {
  const messages = turns.map((t) => ({ role: t.role, content: t.text }));
  const plain = (answer: string) => withoutBold(withoutEmoji(answer)).trim();
  const text = plain(await write(ai, { system: chatSystem(card, query, explanation), messages, effort: 'low' }, signal, (soFar) => onText(plain(soFar))));
  if (!text) throw new AiProblem('The answer was empty. Try again.');
  return text;
}

/** The words in a kana sentence. Null when the answer does not fit the sentence. */
export async function spell(ai: Connection, sentence: string): Promise<Piece[] | null> {
  return readSpelling(await write(ai, { system: SPELL_SYSTEM, messages: [{ role: 'user', content: sentence }], effort: 'low' }, AbortSignal.timeout(20_000), () => {}), sentence);
}
