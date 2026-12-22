import { loadEngine } from '../test/engine';
export async function show(queries: [string, string][]) {
  const engine = await loadEngine();
  for (const [text, sentence] of queries) {
    const card = engine.lookup({ text, sentence, offset: Math.max(0, sentence.indexOf(text)) });
    console.log(`\n### ${text}${sentence === text ? '' : `   in ${sentence}`}`);
    if (card?.kind === 'phrase') for (const p of card.parts) console.log(`  ${p.text}  |  ${p.gloss}  |  ${p.notes.join(' / ')}`);
    else if (card?.kind === 'word') {
      console.log(`  gap: ${card.gap}   kanji: ${card.kanji.map((k) => `${k.char} ${k.meanings.slice(0, 2).join(', ')}`).join(' + ')}`);
      for (const c of card.candidates) console.log(`  ${c.reading} | ${c.pos}${c.form ? `, ${c.form} of ${c.lemma} (${c.lemmaReading})` : ` ${c.lemma}`} | ${c.senses.length} senses: ${c.senses[0].gloss} | ${c.senses.find((s) => s.example)?.example?.[0] ?? '-'}`);
    } else console.log(' ', JSON.stringify(card));
  }
}
