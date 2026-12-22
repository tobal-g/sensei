import { checkKey } from '../background/haiku';
import { clearSaved, countSaved } from '../background/store';
import { lookUpOnSelect } from '../content/lookup-on-select';
import { readSettings, saveSettings } from '../settings';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const key = $<HTMLInputElement>('key');
const status = $('key-status');
const auto = $<HTMLInputElement>('auto');

lookUpOnSelect();

async function drawKey() {
  const { apiKey } = await readSettings();
  key.value = '';
  key.placeholder = apiKey ? `Saved, ends in ${apiKey.slice(-4)}` : 'sk-ant-...';
  $('remove-key').hidden = !apiKey;
}

$('key-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const apiKey = key.value.trim();
  if (!apiKey) return;
  status.textContent = 'Checking the key';
  try {
    await checkKey(apiKey);
  } catch (error) {
    status.textContent = error instanceof Error ? error.message : 'The key could not be checked.';
    return;
  }
  await saveSettings({ apiKey });
  await drawKey();
  status.textContent = 'Saved. Haiku is ready.';
});
$('remove-key').addEventListener('click', async () => {
  await saveSettings({ apiKey: '' });
  await drawKey();
  status.textContent = 'Key removed.';
});

auto.addEventListener('change', () => void saveSettings({ autoExplain: auto.checked }));

async function drawSites() {
  const { offSites } = await readSettings();
  $('off-sites').replaceChildren(...(offSites.length ? offSites.map((site) => {
    const item = document.createElement('li');
    const on = Object.assign(document.createElement('button'), { type: 'button', textContent: 'Turn on' });
    on.addEventListener('click', async () => {
      await saveSettings({ offSites: (await readSettings()).offSites.filter((s) => s !== site) });
      await drawSites();
    });
    item.append(site, on);
    return item;
  }) : ['None. Sensei works everywhere.']));
}

async function drawSaved() {
  const { answers, chats } = await countSaved();
  $('saved').textContent = `${answers} ${answers === 1 ? 'explanation' : 'explanations'} and ${chats} ${chats === 1 ? 'chat' : 'chats'}, kept in this Chrome profile. Repeats are instant and free.`;
}
$('clear').addEventListener('click', async () => {
  if (!confirm('Delete all saved explanations and chats? This cannot be undone.')) return;
  await clearSaved();
  await drawSaved();
});

auto.checked = (await readSettings()).autoExplain;
await Promise.all([drawKey(), drawSites(), drawSaved()]);
