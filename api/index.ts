import type { IncomingMessage, ServerResponse } from 'node:http';
import { ensurePostgresReady, handleHttp } from '../src/server/local-server.js';

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  await ensurePostgresReady();
  await handleHttp(req, res);
}
