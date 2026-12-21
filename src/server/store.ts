import fs from 'node:fs';
import path from 'node:path';
import type {
  CampusDbState,
  McpActivityLog,
  OAuthClientRegistration,
  OAuthTokenBundle,
} from './types.js';

const DATA_DIR = process.env.VERCEL ? path.join('/tmp', '.cm-data') : path.resolve(process.cwd(), '.data');
const DB_PATH = path.join(DATA_DIR, 'campus-meals-db.json');
const TOKEN_PATH = path.join(DATA_DIR, 'mcp-tokens.json');
const CLIENT_REG_PATH = path.join(DATA_DIR, 'mcp-oauth-client.json');

function ensureDataDir(): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

function emptyDb(): CampusDbState {
  return {
    shortlisted: [],
    searchHistory: [],
    partners: [],
    syncedMenus: {},
    activityLogs: [],
  };
}

export function loadDb(): CampusDbState {
  ensureDataDir();
  if (!fs.existsSync(DB_PATH)) {
    const initial = emptyDb();
    saveDb(initial);
    return initial;
  }
  try {
    const raw = fs.readFileSync(DB_PATH, 'utf8');
    const parsed = JSON.parse(raw) as Partial<CampusDbState>;
    return {
      shortlisted: Array.isArray(parsed.shortlisted) ? parsed.shortlisted : [],
      searchHistory: Array.isArray(parsed.searchHistory) ? parsed.searchHistory : [],
      partners: Array.isArray(parsed.partners) ? parsed.partners : [],
      syncedMenus: parsed.syncedMenus && typeof parsed.syncedMenus === 'object' ? parsed.syncedMenus : {},
      activityLogs: Array.isArray(parsed.activityLogs) ? parsed.activityLogs : [],
    };
  } catch {
    return emptyDb();
  }
}

export function saveDb(db: CampusDbState): void {
  ensureDataDir();
  fs.writeFileSync(DB_PATH, JSON.stringify(db, null, 2), 'utf8');
}

export function appendActivityLog(entry: McpActivityLog): void {
  const db = loadDb();
  db.activityLogs.unshift(entry);
  if (db.activityLogs.length > 200) {
    db.activityLogs = db.activityLogs.slice(0, 200);
  }
  saveDb(db);
}

export function loadServerTokens(): OAuthTokenBundle | null {
  const envToken = process.env.SWIGGY_MCP_ACCESS_TOKEN?.trim();
  if (envToken) {
    return {
      accessToken: envToken,
      refreshToken: process.env.SWIGGY_MCP_REFRESH_TOKEN?.trim() || undefined,
      tokenType: 'Bearer',
      obtainedAt: new Date().toISOString(),
      authMode: 'env_token',
    };
  }
  ensureDataDir();
  if (!fs.existsSync(TOKEN_PATH)) return null;
  try {
    const raw = fs.readFileSync(TOKEN_PATH, 'utf8');
    const parsed = JSON.parse(raw) as OAuthTokenBundle;
    if (!parsed.accessToken) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function saveServerTokens(bundle: OAuthTokenBundle): void {
  ensureDataDir();
  fs.writeFileSync(TOKEN_PATH, JSON.stringify(bundle, null, 2), 'utf8');
}

export function clearServerTokens(): void {
  ensureDataDir();
  if (fs.existsSync(TOKEN_PATH)) {
    fs.unlinkSync(TOKEN_PATH);
  }
}

export function loadClientRegistration(redirectUri: string): OAuthClientRegistration | null {
  const envClientId = process.env.SWIGGY_MCP_CLIENT_ID?.trim();
  if (envClientId) {
    return {
      clientId: envClientId,
      clientSecret: process.env.SWIGGY_MCP_CLIENT_SECRET?.trim() || undefined,
      redirectUri,
      registeredAt: new Date().toISOString(),
    };
  }
  ensureDataDir();
  if (!fs.existsSync(CLIENT_REG_PATH)) return null;
  try {
    const raw = fs.readFileSync(CLIENT_REG_PATH, 'utf8');
    const parsed = JSON.parse(raw) as OAuthClientRegistration;
    if (parsed.clientId && parsed.redirectUri === redirectUri) {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

export function saveClientRegistration(reg: OAuthClientRegistration): void {
  ensureDataDir();
  fs.writeFileSync(CLIENT_REG_PATH, JSON.stringify(reg, null, 2), 'utf8');
}
