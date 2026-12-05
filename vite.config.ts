import fs from 'node:fs';
import path from 'node:path';
import type { ServerResponse } from 'node:http';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

function tournamentSyncPlugin(): Plugin {
  const dataDir = path.resolve(process.cwd(), 'data');
  const stateFile = path.join(dataDir, 'tournament.json');
  const sseClients = new Set<ServerResponse>();

  const readStoredState = (): string | null => {
    try {
      if (!fs.existsSync(stateFile)) return null;
      const raw = fs.readFileSync(stateFile, 'utf8').trim();
      return raw || null;
    } catch {
      return null;
    }
  };

  const writeStoredState = (jsonText: string): void => {
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(stateFile, jsonText, 'utf8');
  };

  const broadcastSse = (jsonText: string): void => {
    const frame = `event: state\ndata: ${jsonText}\n\n`;
    for (const res of sseClients) {
      try {
        res.write(frame);
      } catch {
        sseClients.delete(res);
      }
    }
  };

  return {
    name: 'tournament-local-sync',
    configureServer(server) {
      server.middlewares.use('/api/health', (_req, res) => {
        res.setHeader('Content-Type', 'application/json');
        res.end('{"ok":true}');
      });

      server.middlewares.use('/api/auth/status', (_req, res) => {
        res.setHeader('Content-Type', 'application/json');
        res.end('{"protected":false,"authorized":true}');
      });

      server.middlewares.use('/api/events', (req, res) => {
        if (req.method !== 'GET') {
          res.statusCode = 405;
          res.end();
          return;
        }
        res.writeHead(200, {
          'Content-Type': 'text/event-stream',
          'Cache-Control': 'no-cache, no-transform',
          Connection: 'keep-alive',
        });
        res.write(': connected\n\n');
        sseClients.add(res);

        const existing = readStoredState();
        if (existing) {
          res.write(`event: state\ndata: ${existing}\n\n`);
        }

        const keepAlive = setInterval(() => {
          try {
            res.write(': ping\n\n');
          } catch {
            clearInterval(keepAlive);
            sseClients.delete(res);
          }
        }, 15000);

        req.on('close', () => {
          clearInterval(keepAlive);
          sseClients.delete(res);
        });
      });

      server.middlewares.use('/api/state', (req, res) => {
        if (req.method === 'GET') {
          const existing = readStoredState();
          res.setHeader('Content-Type', 'application/json');
          res.end(existing ? `{"state":${existing}}` : '{"state":null}');
          return;
        }

        if (req.method === 'POST') {
          const chunks: Buffer[] = [];
          req.on('data', (chunk: Buffer) => chunks.push(chunk));
          req.on('end', () => {
            try {
              const rawBody = Buffer.concat(chunks).toString('utf8');
              const parsed = JSON.parse(rawBody);
              const normalized = JSON.stringify(parsed);
              writeStoredState(normalized);
              broadcastSse(normalized);
              res.setHeader('Content-Type', 'application/json');
              res.end('{"ok":true}');
            } catch (err) {
              res.statusCode = 400;
              res.setHeader('Content-Type', 'application/json');
              res.end(JSON.stringify({ ok: false, error: String(err) }));
            }
          });
          return;
        }

        res.statusCode = 405;
        res.end();
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), tournamentSyncPlugin()],
  server: {
    port: 5173,
    strictPort: false,
  },
});
