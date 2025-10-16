import { createRouter } from '@ourcodejs/delta';
import { createEndpoint, createHandler } from '@ourcodejs/river';
import { Hono } from 'hono';
import { serve } from '@hono/node-server';
import autocannon from 'autocannon';
import express from 'express';
import http from 'node:http';
import type { RiverEvent } from '@ourcodejs/river/dist/types.js';

const PORT_EXPRESS = 3001;
const PORT_HONO = 3002;
const PORT_DELTA = 3003;
const PORT_DELTA_RIVER = 3004;

// Express server with same endpoints
const expressApp = express();
expressApp.get('/', (req, res) => res.send('Hello from Express!'));
expressApp.get('/user/:id', (req, res) => res.json({ userId: req.params.id }));
expressApp.get('/api/health', (req, res) => res.send('OK'));
expressApp.get('/api/status', (req, res) => res.send('OK'));
expressApp.listen(PORT_EXPRESS, () => {
  console.log(`Express server listening on port ${PORT_EXPRESS}`);
});

// Hono server with same endpoints
const honoApp = new Hono();
honoApp.get('/', (c) => c.text('Hello from Hono!'));
honoApp.get('/user/:id', (c) => c.json({ userId: c.req.param('id') }));
honoApp.get('/api/health', (c) => c.text('OK'));
honoApp.get('/api/status', (c) => c.text('OK'));

serve({
  fetch: honoApp.fetch,
  port: PORT_HONO,
}).on('listening', () => {
  console.log(`Hono server listening on port ${PORT_HONO}`);
});

// Delta server (Node http + Delta router)
const deltaRouter = createRouter(
  {
    path: '/',
    method: 'GET',
    resolver: (req: http.IncomingMessage, res: http.ServerResponse) => {
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end('Hello from Delta!');
    },
  },
  {
    path: '/user/:id',
    method: 'GET',
    resolver: (req: http.IncomingMessage, res: http.ServerResponse, params: Map<string, string>) => {
      const id = params.get('id');
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ userId: id }));
    },
  },
  {
    path: '/api',
    resolver: createRouter(
      {
        path: '/health',
        method: 'GET',
        resolver: (req: http.IncomingMessage, res: http.ServerResponse) => {
          res.writeHead(200, { 'Content-Type': 'text/plain' });
          res.end('OK');
        },
      },
      {
        path: '/status',
        method: 'GET',
        resolver: (req: http.IncomingMessage, res: http.ServerResponse) => {
          res.writeHead(200, { 'Content-Type': 'text/plain' });
          res.end('OK');
        },
      }
    ),
  },
);

const deltaServer = http.createServer((req, res) => {
  const route = deltaRouter.getRoute(req.method ?? 'GET', req.url ?? '/');

  if (!route) {
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('Not Found');
    return;
  }


  route.handler(req, res, route.params);
});

deltaServer.listen(PORT_DELTA, () => {
  console.log(`Delta server listening on port ${PORT_DELTA}`);
});

// Delta River server (Node http + Delta router + River handler)
const deltaRiverRouter = createRouter(
  {
    path: '/',
    method: 'GET',
    resolver: createEndpoint({
      handler: createHandler(({ res }: RiverEvent) => {
        res.writeHead(200, { 'Content-Type': 'text/plain' });
        res.end('Hello from Delta!');
      })
    })
  },
  {
    path: '/user/:id',
    method: 'GET',
    resolver: createEndpoint({
      handler: createHandler(({ res, params }: RiverEvent) => {
        const id = params.get('id');
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ userId: id }));
      })
    })
  },
  {
    path: '/api',
    resolver: createRouter(
      {
        path: '/health',
        method: 'GET',
        resolver: createEndpoint({
          handler: createHandler(({ res }: RiverEvent) => {
            res.writeHead(200, { 'Content-Type': 'text/plain' });
            res.end('OK');
          })
        })
      },
      {
        path: '/status',
        method: 'GET',
        resolver: createEndpoint({
          handler: createHandler(({ res }: RiverEvent) => {
            res.writeHead(200, { 'Content-Type': 'text/plain' });
            res.end('OK');
          })
        })
      }
    ),
  },
);

const deltaRiverServer = http.createServer((req, res) => {
  const route = deltaRiverRouter.getRoute(req.method ?? 'GET', req.url ?? '/');

  if (!route) {
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('Not Found');
    return;
  }


  route.handler(req, res, route.params);
});

deltaRiverServer.listen(PORT_DELTA_RIVER, () => {
  console.log(`DeltaRiver server listening on port ${PORT_DELTA_RIVER}`);
});

// Benchmark function
type ResultSummary = {
  requestsPerSec: number;
  latency: { p50: number; p75?: number; p99?: number; };
  errors: number;
  timeouts: number;
  throughput: number | null;
  durationSeconds?: number;
};

type ResultRecord = {
  name: string;
  endpoint: string;
  port: number;
  summary: ResultSummary;
  raw: any;
};

async function runBenchmarks() {
  console.log('Running benchmarks...');
  const results: ResultRecord[] = [];

  const endpoints = ['/', '/user/123', '/api/health', '/api/status'];

  for (const { name, port } of [
    { name: 'Express', port: PORT_EXPRESS },
    { name: 'Hono', port: PORT_HONO },
    { name: 'Delta', port: PORT_DELTA },
    { name: 'DeltaRiver', port: PORT_DELTA_RIVER },
  ]) {
    for (const endpoint of endpoints) {
      console.log(`\n→ Benchmarking ${name} ${endpoint} on port ${port} ...`);
      const url = `http://localhost:${port}${endpoint}`;
      const result = await autocannon({ url, connections: 100, duration: 10 });
      // Pull useful metrics and store a compact summary
      const summary = {
        requestsPerSec: result.requests.average,
        latency: {
          p50: result.latency.p50,
          p75: result.latency.p75,
          p99: result.latency.p99,
        },
        errors: result.errors ?? 0,
        timeouts: result.timeouts ?? 0,
        throughput: result.throughput && result.throughput.average ? result.throughput.average : null,
        durationSeconds: result.duration,
      };

      results.push({ name, endpoint, port, summary, raw: result });

      // Pretty print the summary
      console.log(`  ${name} ${endpoint} — ${Math.round(summary.requestsPerSec)} req/sec, p50 ${summary.latency.p50} ms, p99 ${summary.latency.p99} ms, errors ${summary.errors}`);
      if (summary.throughput !== null) {
        console.log(`  throughput: ${Math.round(summary.throughput / 1024)} KB/sec`);
      }
    }
  }
  // Comparative summary
  console.log('\n=== Comparative summary by endpoint ===');
  for (const endpoint of endpoints) {
    const rows = results.filter(r => r.endpoint === endpoint).map(r => ({ name: r.name, rps: r.summary.requestsPerSec, p50: r.summary.latency.p50 }));
    rows.sort((a, b) => b.rps - a.rps);
    console.log(`\nEndpoint: ${endpoint}`);
    rows.forEach((r, i) => {
      const best = rows[0].rps;
      const pct = best > 0 ? ((r.rps / best) * 100).toFixed(1) : '0.0';
      console.log(`  ${i + 1}. ${r.name}: ${Math.round(r.rps)} req/sec (${pct}% of best), p50 ${r.p50} ms`);
    });
  }

  // Global ranking by average requests/sec across endpoints
  console.log('\n=== Global framework ranking (avg req/sec) ===');
  const frameworks = Array.from(new Set(results.map(r => r.name)));
  const global = frameworks.map(name => {
    const items = results.filter(r => r.name === name).map(r => r.summary.requestsPerSec);
    const avg = items.reduce((s, v) => s + v, 0) / items.length;
    return { name, avg };
  }).sort((a, b) => b.avg - a.avg);
  global.forEach((g, i) => {
    const best = global[0].avg;
    const pct = best > 0 ? ((g.avg / best) * 100).toFixed(1) : '0.0';
    console.log(`  ${i + 1}. ${g.name}: ${Math.round(g.avg)} req/sec (avg across endpoints) — ${pct}% of best`);
  });

  // Exit cleanly
  process.exit(0);
}

// Wait a bit for servers to be fully up
console.log('Waiting 5 seconds for servers to be fully up...');
setTimeout(() => {
  runBenchmarks();
}, 5000);
