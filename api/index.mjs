import { ensureServerlessReady, handleHttp } from '../dist-server/server/local-server.js';

export default async function handler(req, res) {
  try {
    await ensureServerlessReady();
    await handleHttp(req, res);
  } catch (err) {
    console.error('[Campus Meals] Unhandled serverless error:', err);
    if (!res.headersSent) {
      res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'Internal server error' }));
    }
  }
}
