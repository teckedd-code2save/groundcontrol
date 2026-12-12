import { createServer } from 'node:http';

const api = process.env.API_URL ?? 'http://api:3001';
createServer(async (req, res) => {
  if (req.url !== '/' && req.url !== '/healthz') {
    return res.writeHead(404).end('Not found\n');
  }
  try {
    const upstream = await fetch(api + '/greeting', { signal: AbortSignal.timeout(2000) });
    if (!upstream.ok) throw new Error('API request failed');
    const { greeting } = await upstream.json();
    if (typeof greeting !== 'string' || !greeting) throw new Error('Missing greeting');
    res.setHeader('content-type', 'text/plain; charset=utf-8');
    res.setHeader('cache-control', 'no-store');
    res.end(req.url === '/healthz' ? 'ok\n' : greeting + '\n');
  } catch {
    res.writeHead(503).end('Greeting API unavailable\n');
  }
}).listen(Number(process.env.PORT ?? 3000), '0.0.0.0');
