// api.js — thin fetch wrapper around the game server (including SSE streaming).

const PASSKEY = 'dobby-dnd-passcode';

export function getPasscode() {
  return localStorage.getItem(PASSKEY) || '';
}
export function setPasscode(v) {
  if (v) localStorage.setItem(PASSKEY, v);
  else localStorage.removeItem(PASSKEY);
}

async function req(method, path, body) {
  const headers = {};
  if (body !== undefined) headers['content-type'] = 'application/json';
  const pc = getPasscode();
  if (pc) headers['x-passcode'] = pc;
  const res = await fetch(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  if (res.status === 204) return null;
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { error: text.slice(0, 200) };
  }
  if (!res.ok) {
    const err = new Error(data?.error || `HTTP ${res.status}`);
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}

async function streamPost(path, body, onToken) {
  const headers = { 'content-type': 'application/json' };
  const pc = getPasscode();
  if (pc) headers['x-passcode'] = pc;
  const res = await fetch(path, { method: 'POST', headers, body: JSON.stringify(body) });
  if (!res.ok) {
    const text = await res.text();
    let msg = `HTTP ${res.status}`;
    try { msg = JSON.parse(text)?.error || msg; } catch {}
    throw new Error(msg);
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  let donePayload = null;
  let curEvent = 'message';

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    const lines = buf.split('\n');
    buf = lines.pop() || '';
    for (const rawLine of lines) {
      const line = rawLine.trimEnd();
      if (!line) { curEvent = 'message'; continue; }
      if (line.startsWith('event:')) { curEvent = line.slice(6).trim(); continue; }
      if (line.startsWith('data:')) {
        const dataStr = line.slice(5).trim();
        try {
          const parsed = JSON.parse(dataStr);
          if (curEvent === 'token' && parsed.text && onToken) onToken(parsed.text);
          else if (curEvent === 'done') donePayload = parsed;
          else if (curEvent === 'error') throw new Error(parsed.error || 'stream error');
        } catch (e) {
          if (curEvent === 'error') throw e;
        }
      }
    }
  }
  if (!donePayload) throw new Error('stream ended unexpectedly');
  return donePayload;
}

const cid = (id) => encodeURIComponent(id);

export const api = {
  health: () => req('GET', '/api/health'),
  getDmSettings: () => req('GET', '/api/settings/dm'),
  saveDmSettings: (payload) => req('POST', '/api/settings/dm', payload),
  testDmSettings: (payload) => req('POST', '/api/settings/dm/test', payload || {}),
  detectLocalDm: () => req('GET', '/api/settings/dm/detect-local'),
  list: () => req('GET', '/api/campaigns'),
  create: (name) => req('POST', '/api/campaigns', { name }),
  get: (id, since) => req('GET', `/api/campaigns/${cid(id)}${since != null ? `?since=${since}` : ''}`),
  remove: (id) => req('DELETE', `/api/campaigns/${cid(id)}`),
  importCampaign: (campaign) => req('POST', '/api/import', { campaign }),
  previewCharacter: (id, description) => req('POST', `/api/campaigns/${cid(id)}/character`, { description }),
  addCharacter: (id, character) => req('POST', `/api/campaigns/${cid(id)}/party`, { character }),
  removeCharacter: (id, chId) => req('DELETE', `/api/campaigns/${cid(id)}/party/${encodeURIComponent(chId)}`),
  start: (id, hint) => req('POST', `/api/campaigns/${cid(id)}/start`, { hint }),
  chat: (id, text) => req('POST', `/api/campaigns/${cid(id)}/chat`, { text }),
  chatStream: (id, text, onToken) => streamPost(`/api/campaigns/${cid(id)}/chat/stream`, { text }, onToken),
  equip: (id, heroId, payload) => req('POST', `/api/campaigns/${cid(id)}/heroes/${encodeURIComponent(heroId)}/equip`, payload),
  useItem: (id, heroId, itemId, targetHeroId) => req('POST', `/api/campaigns/${cid(id)}/heroes/${encodeURIComponent(heroId)}/use-item`, { itemId, targetHeroId }),
  levelUp: (id, heroId, choiceId) => req('POST', `/api/campaigns/${cid(id)}/heroes/${encodeURIComponent(heroId)}/levelup`, { choiceId }),
  undo: (id) => req('POST', `/api/campaigns/${cid(id)}/undo`, {}),
  check: (id, characterId) => req('POST', `/api/campaigns/${cid(id)}/check`, { characterId }),
  action: (id, action) => req('POST', `/api/campaigns/${cid(id)}/action`, { action }),
  endCombat: (id) => req('POST', `/api/campaigns/${cid(id)}/combat/end`, {}),
  rest: (id) => req('POST', `/api/campaigns/${cid(id)}/rest`, {}),
  exportUrl: (id) => `/api/campaigns/${cid(id)}/export${getPasscode() ? `?passcode=${encodeURIComponent(getPasscode())}` : ''}`,
};
