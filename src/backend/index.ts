import { createLabServer } from './server';
import { hasStableSigningKey } from '../lib/server/security';

function main() {
  const value = process.env.PORT || '4000';
  const port = Number(value);
  if (!/^\d{1,5}$/.test(value) || port < 1 || port > 65535) throw new Error('PORT must be an integer from 1 to 65535.');
  const host = process.env.HOST || '0.0.0.0';
  const server = createLabServer();
  server.on('error', (error: NodeJS.ErrnoException) => {
    console.error(`TunnelLab API could not listen (${error.code || 'SERVER_ERROR'}).`);
    process.exitCode = 1;
  });
  server.listen(port, host, () => {
    console.log(`TunnelLab API listening on ${host}:${port}. Health: /healthz`);
    if (!hasStableSigningKey()) console.log('Using a process-local signing key. Set TUNNELLAB_SIGNING_SECRET for stable tokens across restarts and replicas.');
  });
  let closing = false;
  function close() {
    if (closing) return;
    closing = true;
    const timer = setTimeout(() => server.closeAllConnections(), 20_000);
    timer.unref();
    server.close(() => clearTimeout(timer));
    server.closeIdleConnections();
  }
  process.once('SIGINT', close);
  process.once('SIGTERM', close);
}

try {
  main();
} catch (error) {
  console.error(error instanceof Error ? error.message : 'TunnelLab API could not start.');
  process.exitCode = 1;
}
