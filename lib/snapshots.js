// snapshots.js — undo stack for live table edits.

import fs from 'node:fs/promises';
import path from 'node:path';

const ROOT = process.env.DM_DATA_DIR || path.resolve(process.cwd(), 'data', 'campaigns');
const KEEP = 10;

function dir(id) {
  if (!/^[a-zA-Z0-9_-]{6,64}$/.test(id)) throw new Error('bad campaign id');
  return path.join(ROOT, `${id}.snapshots`);
}

export async function snapshot(c) {
  const d = dir(c.id);
  await fs.mkdir(d, { recursive: true });
  const file = path.join(d, `${String(c.version || 0).padStart(6, '0')}.json`);
  await fs.writeFile(file, JSON.stringify(c), 'utf8');
  const names = (await fs.readdir(d)).filter((n) => n.endsWith('.json')).sort();
  while (names.length > KEEP) {
    const old = names.shift();
    await fs.unlink(path.join(d, old)).catch(() => {});
  }
}

export async function latest(id) {
  const d = dir(id);
  try {
    const names = (await fs.readdir(d)).filter((n) => n.endsWith('.json')).sort();
    if (!names.length) return null;
    return JSON.parse(await fs.readFile(path.join(d, names[names.length - 1]), 'utf8'));
  } catch (err) {
    if (err.code === 'ENOENT') return null;
    throw err;
  }
}

export async function pop(id) {
  const d = dir(id);
  try {
    const names = (await fs.readdir(d)).filter((n) => n.endsWith('.json')).sort();
    if (!names.length) return null;
    const last = names[names.length - 1];
    const data = JSON.parse(await fs.readFile(path.join(d, last), 'utf8'));
    await fs.unlink(path.join(d, last));
    return data;
  } catch (err) {
    if (err.code === 'ENOENT') return null;
    throw err;
  }
}

export async function removeAll(id) {
  await fs.rm(dir(id), { recursive: true, force: true });
}
