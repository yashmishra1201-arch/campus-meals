import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import {
  disconnectMcp,
  fetchSwiggyRestaurantMenu,
  initializeAndListTools,
  setManualToken,
} from './swiggy-mcp.js';

let handleHttpRef: ((req: http.IncomingMessage, res: http.ServerResponse) => Promise<void>) | null = null;

async function invokeLocalHandler(method: string, urlPath: string): Promise<{ status: number; body: Record<string, unknown> }> {
  const req = new PassThrough() as unknown as http.IncomingMessage;
  req.method = method;
  req.url = urlPath;
  req.headers = { host: 'localhost:4173' };
  (req as unknown as { socket: { remoteAddress: string } }).socket = { remoteAddress: '127.0.0.1' };
  (req as unknown as PassThrough).end();

  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    const resObj = {
      statusCode: 200,
      headers: {} as Record<string, string>,
      writeHead(code: number, hdrs?: Record<string, string>) {
        resObj.statusCode = code;
        if (hdrs) Object.assign(resObj.headers, hdrs);
        return resObj;
      },
      setHeader(k: string, v: string) {
        resObj.headers[k] = v;
      },
      end(data?: string | Buffer) {
        if (data) chunks.push(Buffer.isBuffer(data) ? data : Buffer.from(data));
        const raw = Buffer.concat(chunks).toString('utf8');
        resolve({ status: resObj.statusCode, body: raw ? (JSON.parse(raw) as Record<string, unknown>) : {} });
      },
    };
    const res = resObj as unknown as http.ServerResponse;
    void handleHttpRef!(req, res);
  });
}

async function testPublicMenuHttpScenarios() {
  const origMode = process.env.PERSISTENCE_MODE;
  const origDb = process.env.DATABASE_URL;

  try {
    // 1. JSON mode success
    process.env.PERSISTENCE_MODE = 'json';
    const okRes = await invokeLocalHandler('GET', '/api/public/menu');
    assert.equal(okRes.status, 200);
    assert.equal(okRes.body.source, 'json');
    assert.ok(Array.isArray(okRes.body.menu) && (okRes.body.menu as unknown[]).length > 0);
    assert.ok(Array.isArray(okRes.body.plans) && (okRes.body.plans as unknown[]).length === 4);

    // 2. Unreachable DB -> sanitized 503 (never raw SQL/hostname/500 leak)
    process.env.PERSISTENCE_MODE = 'postgres';
    process.env.DATABASE_URL = 'postgres://user:pass@invalid-host-should-fail.local/db';
    const errRes = await invokeLocalHandler('GET', '/api/public/menu');
    assert.equal(errRes.status, 503);
    assert.equal(errRes.body.code, 'MENU_UNAVAILABLE');
    const errStr = JSON.stringify(errRes.body);
    assert.ok(!errStr.includes('SELECT'), 'Must not leak SQL query');
    assert.ok(!errStr.includes('invalid-host-should-fail'), 'Must not leak DB host');

    console.log('[PASS] /api/public/menu local HTTP & sanitized 503 failure verified');
  } finally {
    if (origMode === undefined) delete process.env.PERSISTENCE_MODE;
    else process.env.PERSISTENCE_MODE = origMode;
    if (origDb === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = origDb;
  }
}

function snapshotFile(filePath: string): string | null {
  return fs.existsSync(filePath) ? fs.readFileSync(filePath, 'utf8') : null;
}

function restoreFile(filePath: string, content: string | null): void {
  if (content === null) {
    if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
  } else {
    fs.writeFileSync(filePath, content, 'utf8');
  }
}

async function testMcpMenuRetryAndSessionRecovery() {
  const origFetch = globalThis.fetch;
  const origMode = process.env.PERSISTENCE_MODE;
  const dataDir = path.resolve(process.cwd(), '.data');
  const tokensPath = path.join(dataDir, 'mcp-tokens.json');
  const dbPath = path.join(dataDir, 'campus-meals-db.json');
  const tokensBackup = snapshotFile(tokensPath);
  const dbBackup = snapshotFile(dbPath);

  process.env.PERSISTENCE_MODE = 'json';

  try {
    await setManualToken('test-access-token', 'test-refresh-token');

    // A. Expired session (401) -> exactly 1 recovery -> recovered session ID sent on subsequent tools/call
    const rpcLog: Array<{ phase: string; method: string; sessionHeader?: string }> = [];
    let phase = 'init';
    let expiredOnce = false;

    globalThis.fetch = (async (_url: string | URL | Request, init?: RequestInit) => {
      const headers = (init?.headers || {}) as Record<string, string>;
      const sessionHeader = headers['Mcp-Session-Id'] || headers['mcp-session-id'];
      const body = JSON.parse(String(init?.body || '{}')) as { method?: string; id?: number };
      const methodName = body.method || '';
      rpcLog.push({ phase, method: methodName, sessionHeader });

      if (phase === 'expired_call' && methodName === 'tools/call' && !expiredOnce) {
        expiredOnce = true;
        return new Response(JSON.stringify({ error: { message: 'Session expired' } }), { status: 401 });
      }
      if (methodName === 'initialize') {
        const sid = phase === 'init' ? 'sess-initial-1' : 'sess-recovered-2';
        return new Response(JSON.stringify({ jsonrpc: '2.0', id: body.id, result: { protocolVersion: '2025-03-26' } }), {
          status: 200,
          headers: { 'Content-Type': 'application/json', 'Mcp-Session-Id': sid },
        });
      }
      if (methodName === 'notifications/initialized') {
        return new Response(null, { status: 202 });
      }
      if (methodName === 'tools/list') {
        return new Response(JSON.stringify({ jsonrpc: '2.0', id: body.id, result: { tools: [] } }), { status: 200 });
      }
      return new Response(
        JSON.stringify({
          jsonrpc: '2.0',
          id: body.id,
          result: {
            structuredContent: {
              restaurant: { id: 'R1', name: 'Test Kitchen' },
              items: [{ id: 'I1', name: 'Paneer Bowl', price: 149, isVeg: true }],
            },
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as typeof fetch;

    await initializeAndListTools();
    phase = 'expired_call';
    const recovered = await fetchSwiggyRestaurantMenu({ restaurantId: 'R1', addressId: 'ADDR-1' });
    assert.equal(recovered.restaurant.name, 'Test Kitchen');
    assert.equal(recovered.items.length, 1);
    assert.equal(recovered.items[0].name, 'Paneer Bowl');
    assert.equal(recovered.items[0].priceInr, 149);

    const recoveryInits = rpcLog.filter((r) => r.phase === 'expired_call' && r.method === 'initialize');
    assert.equal(recoveryInits.length, 1, 'Expired session must trigger exactly one session recovery');

    const retriedToolCall = rpcLog.filter((r) => r.phase === 'expired_call' && r.method === 'tools/call');
    assert.equal(retriedToolCall.length, 2);
    assert.equal(retriedToolCall[0].sessionHeader, 'sess-initial-1');
    assert.equal(retriedToolCall[1].sessionHeader, 'sess-recovered-2');

    // Next call must reuse recovered session ID without re-initializing
    phase = 'followup_call';
    await fetchSwiggyRestaurantMenu({ restaurantId: 'R1', addressId: 'ADDR-2' });
    const followupCalls = rpcLog.filter((r) => r.phase === 'followup_call');
    assert.equal(followupCalls.length, 1);
    assert.equal(followupCalls[0].method, 'tools/call');
    assert.equal(followupCalls[0].sessionHeader, 'sess-recovered-2');

    // B. Transient 503 -> exactly 3 attempts (1 initial + 2 retries) -> succeeds
    let attempts503 = 0;
    globalThis.fetch = (async (_url: string | URL | Request, init?: RequestInit) => {
      attempts503 += 1;
      const body = JSON.parse(String(init?.body || '{}')) as { id?: number };
      if (attempts503 <= 2) {
        return new Response('Upstream busy', { status: 503 });
      }
      return new Response(
        JSON.stringify({
          jsonrpc: '2.0',
          id: body.id,
          result: { structuredContent: { items: [{ id: 'I2', name: 'Dal Khichdi', price: 149, isVeg: true }] } },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as typeof fetch;

    const retried = await fetchSwiggyRestaurantMenu({ restaurantId: 'R1', addressId: 'ADDR-1' });
    assert.equal(attempts503, 3, 'Transient 503 must make exactly 3 attempts');
    assert.equal(retried.items[0].name, 'Dal Khichdi');

    // C. Persistent 500 -> bounded to exactly 1 attempt
    let persistentCount = 0;
    globalThis.fetch = (async () => {
      persistentCount += 1;
      return new Response('Internal error', { status: 500 });
    }) as typeof fetch;

    await assert.rejects(() => fetchSwiggyRestaurantMenu({ restaurantId: 'R1', addressId: 'ADDR-1' }), /HTTP 500/);
    assert.equal(persistentCount, 1, 'Persistent 500 must make exactly 1 attempt');

    console.log('[PASS] Swiggy MCP get_restaurant_menu session recovery, transient 503 retry & bounded failure verified');
  } finally {
    globalThis.fetch = origFetch;
    await disconnectMcp().catch(() => {});
    restoreFile(tokensPath, tokensBackup);
    restoreFile(dbPath, dbBackup);
    if (origMode === undefined) delete process.env.PERSISTENCE_MODE;
    else process.env.PERSISTENCE_MODE = origMode;
  }
}

async function main() {
  const origVercel = process.env.VERCEL;
  process.env.VERCEL = '1';
  try {
    const mod = await import('./local-server.js');
    handleHttpRef = mod.handleHttp;
    await testPublicMenuHttpScenarios();
    await testMcpMenuRetryAndSessionRecovery();
  } finally {
    if (origVercel === undefined) delete process.env.VERCEL;
    else process.env.VERCEL = origVercel;
  }
}

main().catch((err) => {
  console.error('[FAIL] Menu resilience tests failed:', err);
  process.exit(1);
});
