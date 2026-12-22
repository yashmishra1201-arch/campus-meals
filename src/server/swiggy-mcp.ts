import crypto from 'node:crypto';
import { isPostgresEnabled } from '../db/client.js';
import { mcpRepository } from '../db/repos/mcp.js';
import {
  appendActivityLog,
  clearServerTokens,
  loadClientRegistration,
  loadServerTokens,
  saveClientRegistration,
  saveServerTokens,
} from './store.js';

async function persistActivityLog(entry: Parameters<typeof appendActivityLog>[0]): Promise<void> {
  if (isPostgresEnabled()) {
    await mcpRepository.appendActivityLog(entry);
  } else {
    appendActivityLog(entry);
  }
}

async function persistLoadTokens() {
  if (isPostgresEnabled()) {
    if (process.env.SWIGGY_MCP_ACCESS_TOKEN?.trim()) return loadServerTokens();
    return mcpRepository.loadTokens();
  }
  return loadServerTokens();
}

async function persistSaveTokens(bundle: Parameters<typeof saveServerTokens>[0]) {
  if (isPostgresEnabled()) {
    await mcpRepository.saveTokens(bundle);
  } else {
    saveServerTokens(bundle);
  }
}

async function persistClearTokens() {
  if (isPostgresEnabled()) {
    await mcpRepository.clearTokens();
  } else {
    clearServerTokens();
  }
}

async function persistLoadClientReg(redirectUri: string) {
  if (isPostgresEnabled()) {
    if (process.env.SWIGGY_MCP_CLIENT_ID?.trim()) return loadClientRegistration(redirectUri);
    return mcpRepository.loadOauthClient(redirectUri);
  }
  return loadClientRegistration(redirectUri);
}

async function persistSaveClientReg(reg: Parameters<typeof saveClientRegistration>[0]) {
  if (isPostgresEnabled()) {
    await mcpRepository.saveOauthClient(reg);
  } else {
    saveClientRegistration(reg);
  }
}
import type {
  McpToolSchema,
  OAuthClientRegistration,
  OAuthTokenBundle,
  SwiggyAddress,
  SwiggyMenuItem,
  SwiggyMenuResult,
  SwiggyRestaurantSummary,
} from './types.js';

const SWIGGY_MCP_URL = (process.env.SWIGGY_MCP_URL || 'https://mcp.swiggy.com/food').replace(/\/+$/, '');
const SWIGGY_AUTH_METADATA_URL = 'https://mcp.swiggy.com/.well-known/oauth-authorization-server';

interface OAuthMetadata {
  issuer: string;
  authorization_endpoint: string;
  token_endpoint: string;
  registration_endpoint?: string;
  scopes_supported?: string[];
}

interface PendingPkceAuth {
  codeVerifier: string;
  redirectUri: string;
  expiresAt: number;
}

const OAUTH_STATE_TTL_MS = 10 * 60 * 1000;
const localPendingStates = new Map<string, PendingPkceAuth>();

async function persistSaveOauthState(state: string, codeVerifier: string, redirectUri: string): Promise<void> {
  const expiresAtMs = Date.now() + OAUTH_STATE_TTL_MS;
  if (isPostgresEnabled()) {
    await mcpRepository.saveOauthState({
      state,
      codeVerifier,
      redirectUri,
      expiresAt: new Date(expiresAtMs),
    });
    return;
  }
  const now = Date.now();
  for (const [k, v] of localPendingStates.entries()) {
    if (v.expiresAt <= now) localPendingStates.delete(k);
  }
  localPendingStates.set(state, { codeVerifier, redirectUri, expiresAt: expiresAtMs });
}

async function persistConsumeOauthState(state: string): Promise<{ codeVerifier: string; redirectUri: string } | null> {
  if (!state) return null;
  if (isPostgresEnabled()) {
    return mcpRepository.consumeOauthState(state);
  }
  const entry = localPendingStates.get(state);
  localPendingStates.delete(state);
  if (!entry || entry.expiresAt <= Date.now()) return null;
  return { codeVerifier: entry.codeVerifier, redirectUri: entry.redirectUri };
}

let mcpSessionId: string | null = null;
let cachedTools: McpToolSchema[] = [];
let lastConnectionError: string | null = null;
let lastConnectedAt: string | null = null;
let rpcCounter = 1;

const MCP_TIMEOUT_MS = process.env.SWIGGY_MCP_TIMEOUT_MS
  ? Number(process.env.SWIGGY_MCP_TIMEOUT_MS)
  : process.env.VERCEL === '1'
    ? 8_500
    : 20_000;

function base64Url(buf: Buffer): string {
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function summarizeText(value: unknown, maxLen = 220): string {
  const str = typeof value === 'string' ? value : JSON.stringify(value);
  if (!str) return '';
  return str.length > maxLen ? `${str.slice(0, maxLen)}…` : str;
}

async function fetchOAuthMetadata(): Promise<OAuthMetadata> {
  try {
    const res = await fetch(SWIGGY_AUTH_METADATA_URL, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(MCP_TIMEOUT_MS),
    });
    if (res.ok) {
      return (await res.json()) as OAuthMetadata;
    }
  } catch {
    // Fall back to documented Swiggy MCP OAuth 2.1 endpoints
  }
  return {
    issuer: 'https://mcp.swiggy.com/auth',
    authorization_endpoint: 'https://mcp.swiggy.com/auth/authorize',
    token_endpoint: 'https://mcp.swiggy.com/auth/token',
    registration_endpoint: 'https://mcp.swiggy.com/auth/register',
    scopes_supported: ['mcp:tools', 'mcp:resources', 'mcp:prompts'],
  };
}

async function ensureOAuthClient(redirectUri: string, meta: OAuthMetadata): Promise<OAuthClientRegistration> {
  const existing = await persistLoadClientReg(redirectUri);
  if (existing) return existing;

  if (!meta.registration_endpoint) {
    throw new Error('Swiggy OAuth registration endpoint unavailable and SWIGGY_MCP_CLIENT_ID is not configured.');
  }

  const regRes = await fetch(meta.registration_endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    signal: AbortSignal.timeout(MCP_TIMEOUT_MS),
    body: JSON.stringify({
      client_name: 'Campus Meals Admin MCP Client',
      redirect_uris: [redirectUri],
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: 'none',
      scope: 'mcp:tools mcp:resources mcp:prompts',
    }),
  });

  if (!regRes.ok) {
    const body = await regRes.text();
    throw new Error(`Dynamic client registration failed (${regRes.status}): ${summarizeText(body, 200)}`);
  }

  const data = (await regRes.json()) as { client_id?: string; client_secret?: string };
  if (!data.client_id) {
    throw new Error('Dynamic client registration response missing client_id.');
  }

  const reg: OAuthClientRegistration = {
    clientId: data.client_id,
    clientSecret: data.client_secret,
    redirectUri,
    registeredAt: new Date().toISOString(),
  };
  await persistSaveClientReg(reg);
  return reg;
}

export async function startOAuthPkce(redirectUri: string): Promise<{ authorizeUrl: string; state: string }> {
  const meta = await fetchOAuthMetadata();
  const client = await ensureOAuthClient(redirectUri, meta);

  const codeVerifier = base64Url(crypto.randomBytes(32));
  const codeChallenge = base64Url(crypto.createHash('sha256').update(codeVerifier).digest());
  const state = base64Url(crypto.randomBytes(24));

  await persistSaveOauthState(state, codeVerifier, redirectUri);

  const params = new URLSearchParams({
    response_type: 'code',
    client_id: client.clientId,
    redirect_uri: redirectUri,
    scope: (meta.scopes_supported || ['mcp:tools', 'mcp:resources', 'mcp:prompts']).join(' '),
    code_challenge: codeChallenge,
    code_challenge_method: 'S256',
    state,
    resource: SWIGGY_MCP_URL,
  });

  return {
    authorizeUrl: `${meta.authorization_endpoint}?${params.toString()}`,
    state,
  };
}

export async function completeOAuthPkce(code: string, state: string): Promise<OAuthTokenBundle> {
  const pending = await persistConsumeOauthState(state);
  if (!pending) {
    throw new Error('Invalid or expired OAuth state parameter.');
  }

  const meta = await fetchOAuthMetadata();
  const client = await persistLoadClientReg(pending.redirectUri);
  if (!client) {
    throw new Error('OAuth client registration not found for callback.');
  }

  const form = new URLSearchParams({
    grant_type: 'authorization_code',
    code,
    redirect_uri: pending.redirectUri,
    client_id: client.clientId,
    code_verifier: pending.codeVerifier,
    resource: SWIGGY_MCP_URL,
  });
  if (client.clientSecret) {
    form.set('client_secret', client.clientSecret);
  }

  const res = await fetch(meta.token_endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    signal: AbortSignal.timeout(MCP_TIMEOUT_MS),
    body: form.toString(),
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Token exchange failed (${res.status}): ${summarizeText(errText, 240)}`);
  }

  const tokenData = (await res.json()) as {
    access_token?: string;
    refresh_token?: string;
    token_type?: string;
    expires_in?: number;
    scope?: string;
  };

  if (!tokenData.access_token) {
    throw new Error('Token endpoint did not return an access_token.');
  }

  const bundle: OAuthTokenBundle = {
    accessToken: tokenData.access_token,
    refreshToken: tokenData.refresh_token,
    tokenType: tokenData.token_type || 'Bearer',
    expiresAt: tokenData.expires_in ? Date.now() + tokenData.expires_in * 1000 : undefined,
    scope: tokenData.scope,
    obtainedAt: new Date().toISOString(),
    authMode: 'oauth2_pkce',
  };
  await persistSaveTokens(bundle);
  mcpSessionId = null;
  lastConnectionError = null;
  return bundle;
}

export async function setManualToken(accessToken: string, refreshToken?: string): Promise<void> {
  const trimmed = accessToken.trim();
  if (!trimmed) throw new Error('Access token cannot be empty.');
  await persistSaveTokens({
    accessToken: trimmed,
    refreshToken: refreshToken?.trim() || undefined,
    tokenType: 'Bearer',
    obtainedAt: new Date().toISOString(),
    authMode: 'manual_token',
  });
  mcpSessionId = null;
  lastConnectionError = null;
}

let cachedAddresses: { data: SwiggyAddress[]; expiresAt: number } | null = null;
const inFlightCalls = new Map<string, Promise<unknown>>();

export async function disconnectMcp(): Promise<void> {
  await persistClearTokens();
  mcpSessionId = null;
  cachedTools = [];
  cachedAddresses = null;
  lastConnectionError = null;
  lastConnectedAt = null;
}

async function getValidAccessToken(): Promise<string> {
  const bundle = await persistLoadTokens();
  if (!bundle) {
    throw new Error('Not authenticated with Swiggy MCP. Click "Connect with Swiggy" to complete OAuth 2.1 PKCE login.');
  }

  // Refresh if expiring within 60 seconds and refresh_token is available
  if (bundle.expiresAt && bundle.expiresAt - Date.now() < 60_000 && bundle.refreshToken) {
    const meta = await fetchOAuthMetadata();
    const reg = await persistLoadClientReg(
      process.env.SWIGGY_MCP_REDIRECT_URI || `http://localhost:${process.env.PORT || 4173}/api/mcp/oauth/callback`
    );
    if (reg) {
      const form = new URLSearchParams({
        grant_type: 'refresh_token',
        refresh_token: bundle.refreshToken,
        client_id: reg.clientId,
        resource: SWIGGY_MCP_URL,
      });
      if (reg.clientSecret) form.set('client_secret', reg.clientSecret);
      const res = await fetch(meta.token_endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
        signal: AbortSignal.timeout(MCP_TIMEOUT_MS),
        body: form.toString(),
      });
      if (res.ok) {
        const refreshed = (await res.json()) as {
          access_token?: string;
          refresh_token?: string;
          expires_in?: number;
          scope?: string;
        };
        if (refreshed.access_token) {
          const updated: OAuthTokenBundle = {
            ...bundle,
            accessToken: refreshed.access_token,
            refreshToken: refreshed.refresh_token || bundle.refreshToken,
            expiresAt: refreshed.expires_in ? Date.now() + refreshed.expires_in * 1000 : bundle.expiresAt,
            scope: refreshed.scope || bundle.scope,
            obtainedAt: new Date().toISOString(),
          };
          await persistSaveTokens(updated);
          return updated.accessToken;
        }
      }
    }
  }

  return bundle.accessToken;
}

function parseMcpResponseBody(rawText: string, contentType: string | null): unknown {
  if (contentType && contentType.includes('text/event-stream')) {
    const dataLines = rawText
      .split(/\r?\n/)
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).trim())
      .filter((line) => line && line !== '[DONE]');
    for (let i = dataLines.length - 1; i >= 0; i -= 1) {
      try {
        return JSON.parse(dataLines[i]);
      } catch {
        // try earlier event
      }
    }
    throw new Error(`Unable to parse SSE response from Swiggy MCP: ${summarizeText(rawText, 180)}`);
  }
  return JSON.parse(rawText);
}

const MAX_TRANSIENT_RETRIES = 2;

function isTransientHttpStatus(status: number): boolean {
  return status === 429 || status === 502 || status === 503 || status === 504;
}

function isTransientNetworkError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  return err.name === 'TimeoutError' || err.name === 'AbortError' || err.name === 'TypeError';
}

async function sleepMs(ms: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

async function sendJsonRpc(
  method: string,
  params?: Record<string, unknown>,
  isNotification = false,
  allowSessionRecovery = true
): Promise<{
  payload: unknown;
  httpStatus: number;
}> {
  let attempt = 0;
  while (true) {
    const token = await getValidAccessToken();
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      Authorization: `Bearer ${token}`,
    };
    if (mcpSessionId) {
      headers['Mcp-Session-Id'] = mcpSessionId;
    }

    const body: Record<string, unknown> = {
      jsonrpc: '2.0',
      method,
    };
    if (!isNotification) {
      body.id = rpcCounter++;
    }
    if (params !== undefined) {
      body.params = params;
    }

    let res: Response;
    try {
      res = await fetch(SWIGGY_MCP_URL, {
        method: 'POST',
        headers,
        signal: AbortSignal.timeout(MCP_TIMEOUT_MS),
        body: JSON.stringify(body),
      });
    } catch (err) {
      if (attempt < MAX_TRANSIENT_RETRIES && isTransientNetworkError(err)) {
        attempt += 1;
        await sleepMs(300 * attempt);
        continue;
      }
      throw err;
    }

    const sessionHeader = res.headers.get('mcp-session-id');
    if (sessionHeader) {
      mcpSessionId = sessionHeader;
    }

    if (res.status === 401) {
      mcpSessionId = null;
      if (allowSessionRecovery && method !== 'initialize' && method !== 'notifications/initialized') {
        await sendJsonRpc(
          'initialize',
          {
            protocolVersion: '2025-03-26',
            capabilities: {},
            clientInfo: { name: 'campus-meals-admin', version: '1.0.0' },
          },
          false,
          false
        );
        await sendJsonRpc('notifications/initialized', {}, true, false);
        return sendJsonRpc(method, params, isNotification, false);
      }
      lastConnectionError = 'Swiggy MCP returned 401 Unauthorized. Re-authenticate via OAuth 2.1 PKCE.';
      throw Object.assign(new Error(lastConnectionError), { httpStatus: 401 });
    }

    if (isTransientHttpStatus(res.status) && attempt < MAX_TRANSIENT_RETRIES) {
      attempt += 1;
      await sleepMs(300 * attempt);
      continue;
    }

    if (isNotification && (res.status === 202 || res.status === 204 || res.ok)) {
      return { payload: null, httpStatus: res.status };
    }

    const rawText = await res.text();
    if (!res.ok) {
      const errMsg = `Swiggy MCP HTTP ${res.status}: ${summarizeText(rawText, 240)}`;
      throw Object.assign(new Error(errMsg), { httpStatus: res.status });
    }

    const parsed = parseMcpResponseBody(rawText, res.headers.get('content-type')) as {
      error?: { code?: number; message?: string; data?: unknown };
      result?: unknown;
    };

    if (parsed?.error) {
      const msg = parsed.error.message || 'Unknown error';
      if (allowSessionRecovery && /session/i.test(msg) && method !== 'initialize' && method !== 'notifications/initialized') {
        mcpSessionId = null;
        await sendJsonRpc(
          'initialize',
          {
            protocolVersion: '2025-03-26',
            capabilities: {},
            clientInfo: { name: 'campus-meals-admin', version: '1.0.0' },
          },
          false,
          false
        );
        await sendJsonRpc('notifications/initialized', {}, true, false);
        return sendJsonRpc(method, params, isNotification, false);
      }
      throw Object.assign(
        new Error(`MCP JSON-RPC error (${parsed.error.code ?? 'unknown'}): ${msg}`),
        { httpStatus: res.status }
      );
    }

    return { payload: parsed?.result ?? parsed, httpStatus: res.status };
  }
}

export async function initializeAndListTools(): Promise<{
  connected: boolean;
  tools: McpToolSchema[];
  sessionId: string | null;
}> {
  const started = Date.now();
  try {
    await sendJsonRpc('initialize', {
      protocolVersion: '2025-03-26',
      capabilities: {},
      clientInfo: { name: 'campus-meals-admin', version: '1.0.0' },
    });
    await sendJsonRpc('notifications/initialized', {}, true);

    const toolsRes = await sendJsonRpc('tools/list', {});
    const resultObj = toolsRes.payload as { tools?: McpToolSchema[] };
    cachedTools = Array.isArray(resultObj?.tools) ? resultObj.tools : [];
    lastConnectedAt = new Date().toISOString();
    lastConnectionError = null;

    await persistActivityLog({
      id: `log_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      toolName: 'initialize + tools/list',
      timestamp: new Date().toISOString(),
      success: true,
      durationMs: Date.now() - started,
      requestSummary: `POST ${SWIGGY_MCP_URL}`,
      responseSummary: `Discovered ${cachedTools.length} MCP tools: ${cachedTools.map((t) => t.name).join(', ')}`,
      httpStatus: toolsRes.httpStatus,
    });

    return { connected: true, tools: cachedTools, sessionId: mcpSessionId };
  } catch (error) {
    const err = error as Error & { httpStatus?: number };
    lastConnectionError = err.message;
    await persistActivityLog({
      id: `log_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      toolName: 'initialize + tools/list',
      timestamp: new Date().toISOString(),
      success: false,
      durationMs: Date.now() - started,
      requestSummary: `POST ${SWIGGY_MCP_URL}`,
      responseSummary: 'Connection failed',
      errorDetails: err.message,
      httpStatus: err.httpStatus,
    });
    throw err;
  }
}

export async function callMcpTool(toolName: string, args: Record<string, unknown>): Promise<unknown> {
  if (!mcpSessionId) {
    await initializeAndListTools();
  }

  const dedupKey = `${toolName}:${JSON.stringify(args)}`;
  const existingCall = inFlightCalls.get(dedupKey);
  if (existingCall) return existingCall;

  const promise = (async () => {
    const started = Date.now();
    const reqSummary = `${toolName}(${summarizeText(args, 160)})`;

    try {
      const res = await sendJsonRpc('tools/call', { name: toolName, arguments: args });
      const rawResult = res.payload as {
        isError?: boolean;
        content?: Array<{ type?: string; text?: string }>;
        structuredContent?: unknown;
        data?: unknown;
      };

      if (rawResult?.isError) {
        const errText = rawResult.content?.map((c) => c.text).filter(Boolean).join(' ') || 'MCP tool returned isError=true';
        throw Object.assign(new Error(errText), { httpStatus: res.httpStatus });
      }

      let extracted: unknown = rawResult?.structuredContent ?? rawResult?.data ?? rawResult;
      if (Array.isArray(rawResult?.content) && rawResult.content.length > 0 && !rawResult.structuredContent) {
        const textBlock = rawResult.content.find((c) => c.type === 'text' && c.text)?.text;
        if (textBlock) {
          try {
            extracted = JSON.parse(textBlock);
          } catch {
            extracted = { text: textBlock };
          }
        }
      }

      await persistActivityLog({
        id: `log_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        toolName,
        timestamp: new Date().toISOString(),
        success: true,
        durationMs: Date.now() - started,
        requestSummary: reqSummary,
        responseSummary: summarizeText(extracted, 240),
        httpStatus: res.httpStatus,
      });

      return extracted;
    } catch (error) {
      const err = error as Error & { httpStatus?: number };
      await persistActivityLog({
        id: `log_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        toolName,
        timestamp: new Date().toISOString(),
        success: false,
        durationMs: Date.now() - started,
        requestSummary: reqSummary,
        responseSummary: 'Tool call failed',
        errorDetails: err.message,
        httpStatus: err.httpStatus,
      });
      throw err;
    }
  })();

  inFlightCalls.set(dedupKey, promise);
  try {
    return await promise;
  } finally {
    inFlightCalls.delete(dedupKey);
  }
}

export function getMcpStatus() {
  const tokens = loadServerTokens();
  const hasToken = Boolean(tokens?.accessToken);
  const isExpired = Boolean(tokens?.expiresAt && tokens.expiresAt <= Date.now());
  return {
    endpoint: SWIGGY_MCP_URL,
    authenticated: hasToken && !isExpired,
    authMode: tokens?.authMode ?? null,
    tokenObtainedAt: tokens?.obtainedAt ?? null,
    tokenExpiresAt: tokens?.expiresAt ? new Date(tokens.expiresAt).toISOString() : null,
    hasRefreshToken: Boolean(tokens?.refreshToken),
    sessionActive: Boolean(mcpSessionId),
    lastConnectedAt,
    lastError: lastConnectionError,
    tools: cachedTools,
  };
}

function asObj(val: unknown): Record<string, unknown> {
  return val && typeof val === 'object' && !Array.isArray(val) ? (val as Record<string, unknown>) : {};
}

function unwrapData(payload: unknown): Record<string, unknown> {
  const root = asObj(payload);
  if (root.data && typeof root.data === 'object') {
    return asObj(root.data);
  }
  return root;
}

function normalizePriceInr(rawPrice: unknown): number | undefined {
  if (typeof rawPrice !== 'number' || Number.isNaN(rawPrice)) return undefined;
  // Swiggy APIs frequently return prices in paise (e.g. 24900 for ₹249) when >= 1000
  return rawPrice >= 1000 ? Math.round((rawPrice / 100) * 100) / 100 : rawPrice;
}

export async function fetchSwiggyAddresses(forceRefresh = false): Promise<SwiggyAddress[]> {
  if (!forceRefresh && cachedAddresses && cachedAddresses.expiresAt > Date.now()) {
    return cachedAddresses.data;
  }
  const raw = await callMcpTool('get_addresses', {});
  const data = unwrapData(raw);
  const list = (Array.isArray(data.addresses) ? data.addresses : Array.isArray(raw) ? raw : []) as unknown[];
  const mapped = list.map((entry, idx) => {
    const a = asObj(entry);
    return {
      id: String(a.addressId ?? a.id ?? `addr_${idx}`),
      label: typeof a.annotation === 'string' ? a.annotation : typeof a.label === 'string' ? a.label : undefined,
      addressLine:
        typeof a.address === 'string'
          ? a.address
          : typeof a.addressLine === 'string'
            ? a.addressLine
            : typeof a.formattedAddress === 'string'
              ? a.formattedAddress
              : undefined,
      area: typeof a.area === 'string' ? a.area : typeof a.locality === 'string' ? a.locality : undefined,
      city: typeof a.city === 'string' ? a.city : undefined,
      lat: typeof a.lat === 'number' ? a.lat : undefined,
      lng: typeof a.lng === 'number' ? a.lng : undefined,
      raw: entry,
    };
  });
  cachedAddresses = { data: mapped, expiresAt: Date.now() + 30_000 };
  return mapped;
}

function normalizeRestaurant(entry: unknown): SwiggyRestaurantSummary {
  const r = asObj(entry);
  const info = r.info && typeof r.info === 'object' ? asObj(r.info) : r;
  const slaObj = asObj(info.sla);
  const cuisinesRaw = info.cuisines ?? info.cuisine;
  const cuisines = Array.isArray(cuisinesRaw)
    ? cuisinesRaw.map((c) => String(c))
    : typeof cuisinesRaw === 'string'
      ? cuisinesRaw.split(',').map((s) => s.trim()).filter(Boolean)
      : [];

  const imgId = typeof info.cloudinaryImageId === 'string' ? info.cloudinaryImageId : typeof info.imageId === 'string' ? info.imageId : undefined;
  const imageUrl = typeof info.imageUrl === 'string'
    ? info.imageUrl
    : imgId
      ? `https://media-assets.swiggy.com/swiggy/image/upload/fl_lossy,f_auto,q_auto,w_660/${imgId}`
      : undefined;

  return {
    swiggyRestaurantId: String(info.id ?? info.restaurantId ?? ''),
    name: String(info.name ?? 'Unnamed Restaurant'),
    cuisines,
    area: typeof info.areaName === 'string' ? info.areaName : typeof info.area === 'string' ? info.area : undefined,
    locality: typeof info.locality === 'string' ? info.locality : undefined,
    rating: info.avgRating !== undefined ? String(info.avgRating) : info.rating !== undefined ? String(info.rating) : undefined,
    totalRatings: info.totalRatingsString !== undefined ? String(info.totalRatingsString) : undefined,
    sla:
      typeof slaObj.slaString === 'string'
        ? slaObj.slaString
        : typeof info.deliveryTime === 'string'
          ? info.deliveryTime
          : typeof slaObj.deliveryTime === 'number'
            ? `${slaObj.deliveryTime} mins`
            : undefined,
    costForTwo:
      typeof info.costForTwoMessage === 'string'
        ? info.costForTwoMessage
        : typeof info.costForTwo === 'string'
          ? info.costForTwo
          : undefined,
    isVeg: typeof info.veg === 'boolean' ? info.veg : undefined,
    availabilityStatus:
      typeof info.availabilityStatus === 'string'
        ? info.availabilityStatus
        : info.isOpen === true
          ? 'OPEN'
          : info.isOpen === false
            ? 'CLOSED'
            : undefined,
    imageUrl,
    raw: entry,
  };
}

export async function searchSwiggyRestaurants(params: {
  addressId: string;
  query: string;
  offset?: number;
  page?: number;
  cursor?: string;
}): Promise<{
  restaurants: SwiggyRestaurantSummary[];
  nextCursor: string | null;
  nextOffset: number;
  hasMore: boolean;
}> {
  const toolArgs: Record<string, unknown> = {
    addressId: params.addressId,
    query: params.query,
  };
  if (typeof params.offset === 'number' && params.offset > 0) toolArgs.offset = params.offset;
  if (params.cursor) toolArgs.cursor = params.cursor;
  if (params.page && params.page > 1) toolArgs.page = params.page;

  const raw = await callMcpTool('search_restaurants', toolArgs);
  const data = unwrapData(raw);
  const rawList = Array.isArray(data.restaurants)
    ? data.restaurants
    : Array.isArray(data.results)
      ? data.results
      : Array.isArray(raw)
        ? raw
        : [];

  const restaurants = rawList.map(normalizeRestaurant).filter((r) => r.swiggyRestaurantId || r.name);
  const nextCursor =
    typeof data.nextCursor === 'string'
      ? data.nextCursor
      : typeof data.cursor === 'string'
        ? data.cursor
        : null;
  const pagination = asObj(data.pagination);
  const hasMore = Boolean(nextCursor || data.hasMore === true || pagination.hasMore === true);
  const nextOffset = (params.offset || 0) + restaurants.length;

  return {
    restaurants,
    nextCursor,
    nextOffset,
    hasMore,
  };
}

function normalizeMenuItem(entry: unknown, fallbackCategory = 'Menu'): SwiggyMenuItem {
  const item = asObj(entry);
  const info = item.card && typeof item.card === 'object' ? asObj(asObj(item.card).info) : item;
  const vegAttr = asObj(info.itemAttribute).vegClassifier;
  const isVeg =
    typeof info.isVeg === 'boolean'
      ? info.isVeg
      : typeof info.isVeg === 'number'
        ? info.isVeg === 1
        : typeof vegAttr === 'string'
          ? vegAttr.toUpperCase() === 'VEG'
          : undefined;

  const variantsRaw = Array.isArray(info.variants)
    ? info.variants
    : Array.isArray(asObj(info.variantsV2).variantGroups)
      ? (asObj(info.variantsV2).variantGroups as unknown[]).flatMap((g) => {
          const group = asObj(g);
          return Array.isArray(group.variations) ? group.variations : [];
        })
      : [];

  const variants = variantsRaw.map((v) => {
    const vo = asObj(v);
    return {
      name: String(vo.name ?? 'Standard'),
      priceInr: normalizePriceInr(typeof vo.price === 'number' ? vo.price : undefined),
      isDefault: Boolean(vo.default || vo.isDefault),
    };
  });

  const itemImgId = typeof info.imageId === 'string' ? info.imageId : typeof info.cloudinaryImageId === 'string' ? info.cloudinaryImageId : undefined;
  const itemImageUrl = typeof info.imageUrl === 'string'
    ? info.imageUrl
    : itemImgId
      ? `https://media-assets.swiggy.com/swiggy/image/upload/fl_lossy,f_auto,q_auto,w_300/${itemImgId}`
      : undefined;

  return {
    swiggyItemId: String(info.id ?? info.itemId ?? `${info.name ?? 'item'}_${Math.random().toString(36).slice(2, 6)}`),
    name: String(info.name ?? 'Unnamed Dish'),
    category: String(info.category ?? fallbackCategory),
    description: typeof info.description === 'string' ? info.description : undefined,
    isVeg,
    priceInr: normalizePriceInr(info.price ?? info.defaultPrice ?? info.finalPrice),
    inStock: typeof info.inStock === 'boolean' ? info.inStock : info.inStock === 0 ? false : true,
    imageUrl: itemImageUrl,
    variants,
    raw: entry,
  };
}

export async function fetchSwiggyRestaurantMenu(params: {
  restaurantId: string;
  addressId: string;
  cursor?: string;
  page?: number;
}): Promise<SwiggyMenuResult> {
  const toolArgs: Record<string, unknown> = {
    restaurantId: params.restaurantId,
    addressId: params.addressId,
  };
  if (params.cursor) toolArgs.cursor = params.cursor;
  if (params.page && params.page > 1) toolArgs.page = params.page;

  const raw = await callMcpTool('get_restaurant_menu', toolArgs);
  const data = unwrapData(raw);

  const restaurant = normalizeRestaurant(data.restaurant ?? { id: params.restaurantId, name: data.restaurantName ?? 'Restaurant' });
  if (!restaurant.swiggyRestaurantId) restaurant.swiggyRestaurantId = params.restaurantId;

  const items: SwiggyMenuItem[] = [];
  const categoriesSet = new Set<string>();

  if (Array.isArray(data.categories)) {
    for (const catEntry of data.categories) {
      const catObj = asObj(catEntry);
      const catName = String(catObj.title ?? catObj.name ?? catObj.category ?? 'Menu');
      categoriesSet.add(catName);
      const catItems = Array.isArray(catObj.items)
        ? catObj.items
        : Array.isArray(catObj.itemCards)
          ? catObj.itemCards
          : [];
      for (const it of catItems) {
        items.push(normalizeMenuItem(it, catName));
      }
    }
  }

  if (Array.isArray(data.items)) {
    for (const it of data.items) {
      const normalized = normalizeMenuItem(it);
      categoriesSet.add(normalized.category);
      items.push(normalized);
    }
  }

  const nextCursor =
    typeof data.nextCursor === 'string'
      ? data.nextCursor
      : typeof data.cursor === 'string'
        ? data.cursor
        : null;

  const pagination = asObj(data.pagination);
  const currentPage = params.page || 1;
  const hasMore = Boolean(nextCursor || data.hasMore === true || pagination.hasMore === true);

  return {
    restaurant,
    categories: Array.from(categoriesSet),
    items,
    nextCursor,
    hasMore,
    totalCount: typeof data.totalCount === 'number' ? data.totalCount : items.length,
    ...(hasMore ? { nextPage: currentPage + 1 } : {}),
  } as SwiggyMenuResult & { nextPage?: number };
}

export async function searchSwiggyMenu(params: {
  addressId: string;
  query: string;
  vegFilter?: number;
}): Promise<{ items: Array<SwiggyMenuItem & { restaurantId?: string; restaurantName?: string }> }> {
  const toolArgs: Record<string, unknown> = {
    addressId: params.addressId,
    query: params.query,
  };
  if (params.vegFilter === 1) toolArgs.vegFilter = 1;

  const raw = await callMcpTool('search_menu', toolArgs);
  const data = unwrapData(raw);
  const rawItems = Array.isArray(data.items)
    ? data.items
    : Array.isArray(data.results)
      ? data.results
      : Array.isArray(raw)
        ? raw
        : [];

  const items = rawItems.map((entry) => {
    const obj = asObj(entry);
    const normalized = normalizeMenuItem(entry);
    return {
      ...normalized,
      restaurantId: obj.restaurantId ? String(obj.restaurantId) : undefined,
      restaurantName: typeof obj.restaurantName === 'string' ? obj.restaurantName : undefined,
    };
  });

  return { items };
}
