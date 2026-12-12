import { createServer } from 'node:http';

const greeting = 'Hello from GroundControl';
createServer((req, res) => {
  if (req.url === '/healthz') return res.end('ok\n');
  if (req.url === '/greeting') {
    res.setHeader('content-type', 'application/json');
    return res.end(JSON.stringify({ greeting }));
  }
  res.writeHead(404).end('Not found\n');
}).listen(Number(process.env.PORT ?? 3001), '0.0.0.0');
