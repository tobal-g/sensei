# Japanese Shisho

A Chrome extension for learning Japanese. Select a kanji or a word, also in manga and other pictures, and a card explains it. Select a sentence and you get its translation. Write Japanese yourself, and your mistakes are marked and explained. It works with the AI you already use, or with none.

A shisho (師匠, ししょう) is a master who teaches you. Without the long vowel it is a librarian (司書, ししょ), and this one always has the dictionary at hand.

## How it works

1. **The dictionary answers first.** It is part of the extension, so the card appears at once and works offline.
2. **An AI of your choice fills the gaps.** It is asked only when a word has several meanings, could be more than one word, or has no example, and for sentences. It translates a sentence, and the words in it show their meaning when you point at them.
3. **Your own Japanese is checked.** That happens wherever you can type. What is wrong is crossed out with the right text beside it, and one line says why. A word you do not know yet can be written in another language.
4. **Answers are saved.** Selecting the same thing again is instant and costs nothing.
5. **Pictures are read on your computer.** Hold Option and the text in manga, picture books and scanned pages can be clicked and selected, both vertical and horizontal. Furigana is skipped.
6. **The small speaker reads aloud.** It uses a Japanese voice of your computer, so it is free, works offline and sends nothing.
7. **The box at the bottom of every card** is for follow-up questions. Chats are saved too, and are there when you look the same thing up again.

## Install

Shisho is made for Chrome on a Mac. The automatic tests run on Linux, and nobody has tried it on Windows yet. There, Alt takes the place of Option.

1. Download the zip file from the [latest release](https://github.com/tobal-g/shisho/releases/latest) and unzip it.
2. Put the folder where it can stay. Chrome runs the extension from there.
3. Open `chrome://extensions` and turn on **Developer mode** (top right).
4. Click **Load unpacked** and choose the folder.
5. The settings page opens. Choose an AI there. The dictionary works without one.
6. Reload tabs that were already open.

To update, replace the files in the same folder and press the reload arrow on `chrome://extensions`. Chrome ties the settings and saved answers to the folder's location, so do not move or rename it.

### Build it yourself

You need [Node.js](https://nodejs.org) 22.13 or newer. In this folder, run:

```bash
npm install
```

Then run:

```bash
npm run build
```

The first build downloads the dictionaries and the models that read pictures, and puts the extension in `dist`. It takes about 110 MB. Load that folder as above.

## Choose an AI

| Choice | What you need | Good to know |
| --- | --- | --- |
| Claude | [API key](https://platform.claude.com/settings/keys) | Shisho was made and tested with Claude Haiku. Anthropic does not let other apps use a Claude subscription |
| ChatGPT | A Plus or Pro plan | You sign in, and Shisho uses your plan. Sign in again after quitting Chrome |
| OpenAI | [API key](https://platform.openai.com/api-keys) | Paid separately from ChatGPT |
| Google Gemini | [API key](https://aistudio.google.com/apikey) | Has a free tier, where Google may use what you send to improve its products |
| OpenRouter | Sign in, or an [API key](https://openrouter.ai/settings/keys) | Hundreds of models from many makers, some of them free |
| Another service | The address of a server | [Ollama](https://ollama.com), [LM Studio](https://lmstudio.ai) or anything else that works like OpenAI's Chat Completions. On your own computer, nothing leaves it |

Each service starts with a small, quick model, and you can choose another one. Small models on your own computer make more mistakes in Japanese.

Ollama has to allow Shisho first. The settings show the command.

## Use

| To do this | Do this |
| --- | --- |
| Look something up | Select it, or double-click a word |
| Look something up in Google Docs | Drag over it with the mouse. Select the whole phrase for the best answer. A double-click there selects one character, so it shows a single kanji |
| Check what you are writing | Tap Option while you type. It checks the sentence the cursor is in, or what is selected. Selecting a sentence with the mouse does the same |
| See what a word in a sentence means | Point at it in the card |
| Hear a word or a sentence | Click the speaker behind it. In a sentence, clicking a word says it and keeps its meaning open. Click again to stop |
| Put the correction in your text | Click **Replace in my text**. Cmd+Z brings yours back. With several corrections, press it more than once |
| Close the card | Press Escape or click elsewhere. Once you have started typing or chatting, clicking elsewhere keeps the card open |
| Read text in a picture | Hold Option. Click a word, or drag over a phrase. The card stays when you let go |
| Keep reading pictures | Tap Option once. New pages are read as you turn them. Tap it again, or press Escape, to stop. The toolbar button can start it too |
| Look up something you heard or see elsewhere | Click the toolbar button and type or paste it |
| Read a PDF | With the PDF open in Chrome, click the toolbar button, then the button that opens it in the reader. You can also drop a file on the reader |
| Read files on your Mac | On `chrome://extensions`, open Shisho's **Details** and turn on **Allow access to file URLs** |
| Turn it off for a site | Click the toolbar button on that site |

## Privacy

- Dictionary lookups never leave your computer.
- When the AI is needed, the selected text and its sentence go to the service you chose, and to no other. There is no server of Shisho in between. When you tap Option while typing, that is the sentence the cursor is in. Any chat about that card is sent too. Nothing else about the page is sent, such as its address.
- Pictures never leave your computer. A picture of the visible page is taken only while you read pictures, and is kept in memory only.
- Text printed only in kana, as in children's books, is hard to split into words. When you point at such a sentence in a picture, the AI gets that sentence to work out its words and their normal spelling.
- Text over 100 characters is sent only when you press the button on the card, or tap Option on it while typing. Automatic requests can be turned off in the settings.
- API keys are stored unencrypted in your Chrome profile. Web pages cannot read them. Use a separate key with a low spending limit.
- The sign-in to ChatGPT is kept in memory only, so it ends when Chrome quits. OpenRouter's sign-in makes a key for Shisho, which is stored like any other.
- Saved answers and chats stay in your Chrome profile and can be deleted in the settings.

## Limits

- Reading pictures makes mistakes, mostly with handwriting, sound effects, decorated titles and very small text. Zooming in helps. If a card looks odd, compare its title with the page.
- The first picture after starting Chrome takes a few seconds, because the reader has to load. After that, a new page usually takes a couple of seconds, and a page it has just read is instant.
- The check can miss a mistake or see one that is not there. Ask in the box when a correction looks odd.
- The voice chooses how to read the kanji in a sentence, and it can be wrong. A word with several readings is said the way the card shows it. For a better voice, open System Settings, Accessibility, Read & Speak (Spoken Content on an older macOS), click the info button next to the system voice, and download a better version of a Japanese one. If the old voice stays, or no sound comes, restart Chrome.
- Only a short tap of Option checks your writing. Holding it, or typing an accent with it, does nothing special.
- Chrome's own PDF viewer does not let extensions see the selection. Use the included reader.
- Google Docs draws its text as a picture and only hands over what you selected, not the sentence around it. For a single word, the card shows the likely meaning. This relies on how Google Docs works today, so a change by Google could break it. If it does, paste the text into the toolbar popup. A correction that Docs does not take is copied, so Cmd+V puts it in. Bold or colored words between two corrections lose their look.
- Other sites that draw their text as a picture do not share the selection. Hold Option there.
- Chrome does not allow extensions on its own pages or in the Chrome Web Store.

## Development

| Command | What it does |
| --- | --- |
| `npm run typecheck` | Checks the types |
| `npm test` | Tests the dictionary, grammar, prompts and text selection in pictures |
| `npm run e2e` | Tests the built extension in Chromium against stand-ins for the AI services. Needs [Playwright](https://playwright.dev) installed globally |
| `node test/e2e/run.mjs --only keys` | Runs one group, such as `keys`, `sign-in`, `own-server`, `voice` or `typing` |
| `node test/e2e/run.mjs --pictures` | Runs only the checks of text in pictures |
| `node test/e2e/run.mjs --google-docs` | Runs the Google Docs checks on a public sample document on the real site |
| `npm run data` | Downloads the dictionaries and models again |
| `node scripts/try.mjs 通って ジムに通ってみたいです` | Prints the instant card for a selection in a sentence |

- `src/engine`: dictionary, word splitting, verb forms and grammar
- `src/providers.ts`: the AI services. One that works like OpenAI's needs an entry here, one line in `src/background/ai/index.ts` and one in `src/pages/services.ts`
- `src/background/ai`: how to talk to each service
- `src/background`: prompts and saved answers
- `src/scan`: finding and reading text in pictures
- `src/content`: reading the selection, choosing text in pictures and placing the card
- `src/ui`: the card
- `src/reader`, `src/pages`: the PDF reader, popup and settings

## Credits

Dictionary data comes from [JMdict and KANJIDIC2](https://www.edrdg.org/), the property of the [Electronic Dictionary Research and Development Group](https://www.edrdg.org/edrdg/licence.html), used under the group's licence. Example sentences come from the [Tatoeba project](https://tatoeba.org) (CC BY 2.0 FR). Words are split with [kuromoji.js](https://github.com/takuyaa/kuromoji.js), and PDFs are drawn with [PDF.js](https://mozilla.github.io/pdf.js/).

Text in pictures is found with PP-OCRv6 from [PaddleOCR](https://github.com/PaddlePaddle/PaddleOCR) and read with [CharSpot](https://huggingface.co/muscgab/manga-ocr-charspot), both under the Apache License 2.0. They run in [ONNX Runtime Web](https://onnxruntime.ai) (MIT).

## Licence

Shisho's own code is under the [MIT licence](LICENSE). The dictionaries, models and libraries that the build adds keep their own licences. JMdict and KANJIDIC2 are under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). The build lists all of them in `licences.txt`, which has to stay with the extension when you pass it on.
