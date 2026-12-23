// The part of the settings page where an AI service is chosen and connected.
import { listModels, type Model } from '../background/ai';
import { accountName, planSignIn, readRegistration, signOut, signedIn } from '../background/ai/chatgpt';
import { AiProblem } from '../background/ai/problem';
import { USAGE_PAGE } from '../messages';
import { PROVIDERS, connectionTo, readAddress, type Connection, type ProviderId } from '../providers';
import { readSettings, saveService, saveSettings, type Settings } from '../settings';
import { h } from '../ui/dom';
import { routerSignIn, signIn } from './sign-in';

const ABOUT: Record<ProviderId, string> = {
  claude: 'API key. Shisho was made and tested with it',
  chatgpt: 'Sign in with your Plus or Pro plan',
  openai: 'API key',
  gemini: 'API key, with a free tier',
  openrouter: 'Sign in or API key. Many models, some free',
  own: 'Ollama, LM Studio or a compatible server',
};
const IDS = Object.keys(ABOUT) as ProviderId[];

const link = (label: string, href: string) => h('a', { href, target: '_blank', rel: 'noreferrer' }, label);
const button = (label: string, onclick: () => void, className = '') => h('button', { type: 'button', class: className, onclick }, label);

export async function chooseService(place: HTMLElement) {
  let open = (await readSettings()).provider;
  let status: Node | string = '';
  let busy = false;
  let choosing = false;

  /** Runs one step, says what came of it, and draws everything again. */
  async function act(waiting: string, action: () => Promise<string>) {
    if (busy) return;
    busy = true;
    const line = place.querySelector('[role="status"]');
    if (line) line.textContent = waiting;
    try {
      status = await action();
    } catch (error) {
      const known = error instanceof AiProblem;
      if (!known) console.error(error);
      status = known ? error.message : 'Something went wrong. Try again.';
      if (line?.isConnected) { line.textContent = status; busy = false; return; }
    }
    busy = false;
    await draw();
  }

  /** Makes sure it works before it is used. */
  async function connect(id: ProviderId, ai: Connection, changes: { key?: string; model?: string }, more: Partial<Settings> = {}): Promise<string> {
    const models = await listModels(ai);
    const model = ai.model || firstChoice(models);
    if (!model) throw new AiProblem('There is no model yet. Download one first.');
    if (models.length && !models.some((m) => m.id === model)) throw new AiProblem(`${PROVIDERS[id].company} has no model called ${model}.`);
    await saveService(id, { ...changes, ...(model !== PROVIDERS[id].model && { model }) }, { ...more, provider: id });
    choosing = false;
    return `Ready. Shisho uses ${id === 'own' ? model : PROVIDERS[id].name} now.`;
  }

  async function draw() {
    const settings = await readSettings();
    const isSignedIn = await signedIn();
    const connected = (id: ProviderId) => (id === 'chatgpt' ? isSignedIn && connectionTo(id, settings) : connectionTo(id, settings));
    place.replaceChildren(...await Promise.all(IDS.map(async (id) => {
      const radio = h('input', { type: 'radio', name: 'service', value: id, checked: id === open });
      radio.addEventListener('change', async () => {
        open = id;
        choosing = false;
        status = '';
        if (connected(id)) { await saveSettings({ provider: id }); status = `Shisho uses ${PROVIDERS[id].name} now.`; }
        await draw();
        place.querySelector<HTMLInputElement>(`input[value="${id}"]`)?.focus();
      });
      const used = settings.provider === id && connected(id);
      return h('div', { class: 'service' },
        h('label', {}, radio, h('b', {}, PROVIDERS[id].name), h('span', {}, ABOUT[id]), used ? h('span', { class: 'used' }, 'In use') : null),
        id === open ? h('div', { class: 'setup' }, ...await setup(id, settings, Boolean(connected(id)))) : null);
    })));
  }

  async function setup(id: ProviderId, settings: Settings, ready: boolean): Promise<(Node | null)[]> {
    const line = h('p', {}, status);
    line.setAttribute('role', 'status');
    const model = ready ? modelLine(id, connectionTo(id, settings)!) : null;
    if (id === 'chatgpt') return [...await planSetup(ready), model, line];
    if (id === 'own') return [ownForm(settings, ready), model, line, ownHelp()];
    const saved = settings.keys[id];
    const router = id === 'openrouter' && !saved
      ? h('p', {}, button('Sign in with OpenRouter', () => void act('Waiting for OpenRouter. Finish signing in, in the other tab.', async () => {
        let done = '';
        await signIn(routerSignIn(async (key) => { done = await connect(id, { ...connectionTo(id, { ...settings, keys: { [id]: key } })! }, { key }); }));
        return done;
      }), 'main'), ' or paste a key:') : null;
    return [router, keyForm(id, settings, saved), model, line,
      saved && id !== 'gemini' ? null : h('p', { class: 'hint' }, ...(saved ? [] : [link('Get a key', PROVIDERS[id].keyPage!), '. ']), id === 'gemini' ? 'On the free tier, Google may use what Shisho sends to improve its products.' : '')];
  }

  function keyForm(id: ProviderId, settings: Settings, saved?: string) {
    const input = h('input', { id: 'key', type: 'password', autocomplete: 'off', spellcheck: false, placeholder: saved ? `Saved, ends in ${saved.slice(-4)}` : 'API key' });
    input.setAttribute('aria-label', `${PROVIDERS[id].name} API key`);
    const form = h('form', {}, input, h('button', { type: 'submit' }, 'Save key'),
      saved ? button('Remove key', () => void act('', async () => { await saveService(id, { key: '' }); return 'Key removed.'; })) : null);
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      const key = input.value.trim();
      if (key) void act('Checking the key', () => connect(id, connectionTo(id, { ...settings, keys: { [id]: key } })!, { key }));
    });
    return form;
  }

  async function planSetup(ready: boolean) {
    const enter = (another: boolean) => void act('Waiting for ChatGPT. Finish signing in, in the other tab.', async () => {
      await signIn(await planSignIn(another));
      const { models } = await readSettings();
      const ai = connectionTo('chatgpt', { ...await readSettings(), models: { chatgpt: models.chatgpt || '-' } })!;
      // Another account can have other models.
      const offered = await listModels(ai);
      const model = offered.some((m) => m.id === models.chatgpt) ? models.chatgpt! : firstChoice(offered);
      if (!model) throw new AiProblem('This ChatGPT plan has no model that Shisho can use.');
      await saveService('chatgpt', { model }, { provider: 'chatgpt' });
      return 'You\'re using your ChatGPT plan.';
    });
    if (ready) {
      return [h('p', {}, `Signed in${await accountName() ? ` as ${await accountName()}` : ''}. Using ChatGPT plan. `, link('Manage usage', USAGE_PAGE), ' ',
        button('Sign out', () => void act('Signing out', async () => (await signOut() ? 'Signed out.' : 'Signed out here, but OpenAI could not be told. You can disconnect Shisho in the settings of ChatGPT.')), 'link'))];
    }
    const known = Boolean((await readRegistration()).client);
    return [h('p', {}, button('Continue with ChatGPT', () => enter(false), 'main'), ...(known ? [' ', button('Use another account', () => enter(true), 'link')] : [])),
      h('p', { class: 'hint' }, 'Shisho then uses your plan, not an API key. You sign in again after quitting Chrome, because the sign-in is never written to disk.')];
  }

  function ownForm(settings: Settings, ready: boolean) {
    const address = h('input', { id: 'address', type: 'text', autocomplete: 'off', spellcheck: false, placeholder: 'http://localhost:11434', value: settings.address });
    address.setAttribute('aria-label', 'Address of the server');
    const key = h('input', { id: 'key', type: 'password', autocomplete: 'off', spellcheck: false, placeholder: settings.keys.own ? `Key saved, ends in ${settings.keys.own.slice(-4)}` : 'Key, if it needs one' });
    key.setAttribute('aria-label', 'Key of the server');
    const form = h('form', {}, address, key, h('button', { type: 'submit' }, 'Connect'),
      ready ? button('Disconnect', () => void act('', async () => { await saveService('own', { key: '', model: '' }, { address: '' }); return 'Disconnected.'; })) : null);
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      void act('Connecting', async () => {
        const place = readAddress(address.value || address.placeholder);
        const same = place === settings.address;
        // A key belongs to one server and must not go to another.
        const own = key.value.trim() || (same ? settings.keys.own ?? '' : '');
        const model = same ? settings.models.own ?? '' : '';
        return connect('own', { id: 'own', company: PROVIDERS.own.company, address: place, key: own, model }, { key: own }, { address: place });
      });
    });
    return form;
  }

  const ownHelp = () => h('p', { class: 'hint' }, 'Ollama has to allow Shisho first. On a Mac, run this in Terminal and open Ollama again: ',
    h('code', {}, `launchctl setenv OLLAMA_ORIGINS "${location.origin}"`), ' It lasts until the Mac restarts.');

  function modelLine(id: ProviderId, ai: Connection) {
    if (!choosing) return h('p', {}, 'Model: ', h('b', {}, ai.model), ' ', button('Change', () => { choosing = true; status = ''; void draw(); }, 'link'));
    const input = h('input', { id: 'model', type: 'text', autocomplete: 'off', spellcheck: false, placeholder: ai.model });
    input.setAttribute('aria-label', 'Model');
    input.setAttribute('list', 'models');
    const list = h('datalist', { id: 'models' });
    listModels(ai).then((models) => list.replaceChildren(...models.map((m) => h('option', { value: m.id }, m.name ?? ''))), () => {});
    const form = h('form', {}, input, list, h('button', { type: 'submit' }, 'Use'), button('Cancel', () => { choosing = false; void draw(); }));
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      const model = input.value.trim();
      if (model) void act('Checking the model', async () => { const done = await connect(id, { ...ai, model }, { model }); return done; });
      else { choosing = false; void draw(); }
    });
    setTimeout(() => input.focus());
    return form;
  }

  await draw();
}

/** Something small when there is a choice, because a card should not keep anyone waiting. */
const firstChoice = (models: Model[]): string => (models.find((m) => /luna|mini|nano|haiku|flash|lite/i.test(m.id)) ?? models[0])?.id ?? '';
