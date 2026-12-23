// The licences of everything in the built extension. Whoever passes it on has to pass these on too.
import { readFileSync, readdirSync } from 'node:fs';

const read = (file) => readFileSync(file, 'utf8').trim();
const line = '='.repeat(78);

const DATA = `Dictionary: JMdict and KANJIDIC2, the property of the Electronic Dictionary Research and Development Group, used in conformance with the Group's licence.
  https://www.edrdg.org/wiki/index.php/JMdict-EDICT_Dictionary_Project
  https://www.edrdg.org/wiki/index.php/KANJIDIC_Project
  https://www.edrdg.org/edrdg/licence.html
  data/dict.bin and data/kanji.json were made from these files, and are under the same licence:
  Creative Commons Attribution-ShareAlike 4.0, https://creativecommons.org/licenses/by-sa/4.0/legalcode

Example sentences: the Tatoeba project, https://tatoeba.org
  Creative Commons Attribution 2.0 France, https://creativecommons.org/licenses/by/2.0/fr/legalcode

Finding text in pictures (scan/find.onnx): PP-OCRv6 by the PaddlePaddle authors
  https://huggingface.co/PaddlePaddle/PP-OCRv6_small_det_onnx
  Apache License 2.0, printed below

Reading text in pictures (scan/read.onnx, scan/letters.json): CharSpot by muscgab. Its notice is in scan/NOTICE.md.
  https://huggingface.co/muscgab/manga-ocr-charspot
  Apache License 2.0, printed below

PDF files: the fonts, character maps and decoders of PDF.js have their licences next to them, in the folder pdf.`;

/** Copied as they are, so no bundle mentions them. */
const COPIED = ['kuromoji', 'onnxruntime-web', 'pdfjs-dist'];
const MIT = (holder) => read('LICENSE').replace(/^Copyright .*$/m, `Copyright (c) ${holder}`);
/** Packages that come without the text of their licence. */
const MISSING = {
  'onnxruntime-common': MIT('Microsoft Corporation'),
  'onnxruntime-web': `${MIT('Microsoft Corporation')}\n\nThe parts that ONNX Runtime itself is made of: https://github.com/microsoft/onnxruntime/blob/v${JSON.parse(read('node_modules/onnxruntime-web/package.json')).version}/ThirdPartyNotices.txt`,
  standardwebhooks: MIT('Standard Webhooks'),
};

/** `files` are all files whose code ended up in the extension. */
export function licences(files) {
  const names = new Set([...COPIED, ...files.flatMap((file) => file.match(/.*node_modules\/((?:@[^/]+\/)?[^/]+)\//)?.[1] ?? [])]);
  let apache = '';
  const packages = [...names].sort().map((name) => {
    const folder = `node_modules/${name}`;
    const { version, homepage, repository } = JSON.parse(read(`${folder}/package.json`));
    const texts = readdirSync(folder).filter((file) => /^(licen[cs]e|notice|copying)/i.test(file)).sort().map((file) => read(`${folder}/${file}`));
    if (!texts.length) texts.push(MISSING[name] ?? (() => { throw new Error(`${name} comes without a licence. Look it up and add it to scripts/licences.mjs`); })());
    const shown = texts.map((text) => {
      if (!/Apache License\s+Version 2\.0/.test(text)) return text;
      // What follows the terms is about one package only.
      apache ||= text.replace(/(END OF TERMS AND CONDITIONS)[\s\S]*/, '$1');
      const own = text.match(/^\s*Copyright (?!\[|\{|notice|License).*$/m)?.[0].trim();
      return `Apache License 2.0, printed at the end${own ? `\n${own}` : ''}`;
    });
    return `${name} ${version}\n${(homepage ?? repository?.url ?? repository ?? '').replace('github:', 'https://github.com/')}\n\n${shown.join('\n\n')}`;
  });
  return `${[`Japanese Shisho\n\n${read('LICENSE')}`, DATA, ...packages, apache].join(`\n\n${line}\n\n`)}\n`;
}
