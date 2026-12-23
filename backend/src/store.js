// Tiny key/value store: Upstash Redis (free, survives Render restarts) if configured, else a local file.
import fs from 'node:fs/promises';

const URL_ = process.env.UPSTASH_REDIS_REST_URL;
const AUTH = { authorization: `Bearer ${process.env.UPSTASH_REDIS_REST_TOKEN}` };
const file = (k) => new URL(`../${k.replace(/\W/g, '_')}.json`, import.meta.url);

export async function load(key) {
  try {
    if (URL_) {
      const r = await fetch(`${URL_}/get/${key}`, { headers: AUTH }).then((x) => x.json());
      return r.result ? JSON.parse(r.result) : null;
    }
    return JSON.parse(await fs.readFile(file(key), 'utf8'));
  } catch {
    return null;
  }
}

export async function save(key, val) {
  try {
    const body = JSON.stringify(val);
    if (URL_) await fetch(`${URL_}/set/${key}`, { method: 'POST', headers: AUTH, body });
    else await fs.writeFile(file(key), body);
  } catch (e) {
    console.error('save failed:', e.message);
  }
}