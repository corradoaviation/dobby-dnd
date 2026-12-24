// api.js — thin fetch wrapper around the game server.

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

const cid = (id) => encodeURIComponent(id);

export const api = {
  health: () => req('GET', '/api/health'),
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
  undo: (id) => req('POST', `/api/campaigns/${cid(id)}/undo`, {}),
  check: (id, characterId) => req('POST', `/api/campaigns/${cid(id)}/check`, { characterId }),
  action: (id, action) => req('POST', `/api/campaigns/${cid(id)}/action`, { action }),
  endCombat: (id) => req('POST', `/api/campaigns/${cid(id)}/combat/end`, {}),
  rest: (id) => req('POST', `/api/campaigns/${cid(id)}/rest`, {}),
  exportUrl: (id) => `/api/campaigns/${cid(id)}/export${getPasscode() ? `?passcode=${encodeURIComponent(getPasscode())}` : ''}`,
};
