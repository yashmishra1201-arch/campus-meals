import { ensureServerlessReady, handleHttp } from '../dist-server/server/local-server.js';

export default async function handler(req, res) {
  await ensureServerlessReady();
  await handleHttp(req, res);
}
