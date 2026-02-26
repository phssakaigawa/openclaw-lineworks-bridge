import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const PERSIST_PATH = resolve(__dirname, '../../data/channel-state.json');

/**
 * In-memory store mapping replyToken → LINE WORKS target info.
 */
const TTL_MS = 5 * 60 * 1000;

class ReplyTokenStore {
  constructor() {
    this._store = new Map();
  }

  set(replyToken, target) {
    const entry = typeof target === 'string'
      ? { userId: target, channelId: undefined, createdAt: Date.now() }
      : { userId: target.userId, channelId: target.channelId, createdAt: Date.now() };
    this._store.set(replyToken, entry);
    this._cleanup();
  }

  get(replyToken) {
    const entry = this._store.get(replyToken);
    if (!entry) return null;
    if (Date.now() - entry.createdAt > TTL_MS) {
      this._store.delete(replyToken);
      return null;
    }
    return { userId: entry.userId, channelId: entry.channelId };
  }

  delete(replyToken) {
    this._store.delete(replyToken);
  }

  _cleanup() {
    const now = Date.now();
    for (const [key, entry] of this._store) {
      if (now - entry.createdAt > TTL_MS) this._store.delete(key);
    }
  }
}

export const replyTokenStore = new ReplyTokenStore();

/**
 * Track known channel IDs and user→channel mapping.
 * Persists to disk so it survives restarts.
 */
class KnownChannelStore {
  constructor() {
    this._channels = new Set();
    this._userContext = new Map();
    this._load();
  }

  add(channelId) {
    if (channelId) {
      const isNew = !this._channels.has(channelId);
      this._channels.add(channelId);
      if (isNew) this._save();
    }
  }

  has(id) {
    return this._channels.has(id);
  }

  setUserContext(userId, channelId) {
    if (userId && channelId) {
      this._userContext.set(userId, channelId);
      console.log(`[channels] User ${userId} context → channel ${channelId}`);
      this._save();
    }
  }

  getUserContext(userId) {
    return this._userContext.get(userId) || null;
  }

  clearUserContext(userId) {
    this._userContext.delete(userId);
    this._save();
  }

  _load() {
    try {
      if (existsSync(PERSIST_PATH)) {
        const data = JSON.parse(readFileSync(PERSIST_PATH, 'utf8'));
        if (data.channels) {
          for (const ch of data.channels) this._channels.add(ch);
        }
        if (data.userContext) {
          for (const [k, v] of Object.entries(data.userContext)) {
            this._userContext.set(k, v);
          }
        }
        console.log(`[channels] Loaded state: ${this._channels.size} channels, ${this._userContext.size} user contexts`);
      }
    } catch (err) {
      console.warn('[channels] Failed to load state:', err.message);
    }
  }

  _save() {
    try {
      mkdirSync(dirname(PERSIST_PATH), { recursive: true });
      const data = {
        channels: [...this._channels],
        userContext: Object.fromEntries(this._userContext),
      };
      writeFileSync(PERSIST_PATH, JSON.stringify(data, null, 2));
    } catch (err) {
      console.warn('[channels] Failed to save state:', err.message);
    }
  }
}

export const knownChannels = new KnownChannelStore();
