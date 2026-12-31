import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import fs from 'node:fs';
import path from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';

const CSV_RELATIVE_PATH = 'definitions/Ile du Diable locations.csv';
const RULES_RELATIVE_PATH = 'definitions/connection-rules.json';

/**
 * Vite dev-server plugin providing two-way sync with definitions/Ile du Diable locations.csv:
 *  - GET  /api/locations-csv  -> returns current CSV text from disk
 *  - PUT  /api/locations-csv  -> writes updated CSV text to disk (atomic temp + rename)
 *  - File watcher emits custom HMR event `csv:updated` when edited externally (e.g. VS Code/Excel)
 */
function csvSyncPlugin(): Plugin {
  let lastWrittenByApp = 0;

  return {
    name: 'ile-du-diable-csv-sync',
    configureServer(server) {
      const csvFullPath = path.resolve(server.config.root, CSV_RELATIVE_PATH);
      const rulesFullPath = path.resolve(server.config.root, RULES_RELATIVE_PATH);

      // Watch CSV and connection-rules.json for external edits
      server.watcher.add([csvFullPath, rulesFullPath]);
      server.watcher.on('change', (changedPath) => {
        const resolved = path.resolve(changedPath);
        if (resolved === rulesFullPath) {
          try {
            const content = fs.readFileSync(rulesFullPath, 'utf-8');
            server.ws.send({
              type: 'custom',
              event: 'rules:updated',
              data: { content, path: RULES_RELATIVE_PATH, timestamp: Date.now() },
            });
          } catch (err) {
            console.error('[csv-sync] Failed reading updated connection-rules.json:', err);
          }
          return;
        }
        if (resolved !== csvFullPath) return;
        // Ignore the echo right after the app itself wrote the file
        if (Date.now() - lastWrittenByApp < 500) return;

        try {
          const content = fs.readFileSync(csvFullPath, 'utf-8');
          server.ws.send({
            type: 'custom',
            event: 'csv:updated',
            data: { content, path: CSV_RELATIVE_PATH, timestamp: Date.now() },
          });
        } catch (err) {
          console.error('[csv-sync] Failed reading updated CSV:', err);
        }
      });

      server.middlewares.use(
        '/api/connection-rules',
        (req: IncomingMessage, res: ServerResponse, next: () => void) => {
          if (req.method === 'GET') {
            try {
              if (!fs.existsSync(rulesFullPath)) {
                res.statusCode = 404;
                res.setHeader('Content-Type', 'application/json');
                res.end(JSON.stringify({ error: `Not found: ${RULES_RELATIVE_PATH}` }));
                return;
              }
              const content = fs.readFileSync(rulesFullPath, 'utf-8');
              res.statusCode = 200;
              res.setHeader('Content-Type', 'application/json; charset=utf-8');
              res.end(content);
            } catch (err) {
              res.statusCode = 500;
              res.setHeader('Content-Type', 'application/json');
              res.end(JSON.stringify({ error: String(err) }));
            }
            return;
          }
          next();
        }
      );

      server.middlewares.use(
        '/api/locations-csv',
        (req: IncomingMessage, res: ServerResponse, next: () => void) => {
          if (req.method === 'GET') {
            try {
              if (!fs.existsSync(csvFullPath)) {
                res.statusCode = 404;
                res.setHeader('Content-Type', 'application/json');
                res.end(JSON.stringify({ error: `CSV not found at ${CSV_RELATIVE_PATH}` }));
                return;
              }
              const content = fs.readFileSync(csvFullPath, 'utf-8');
              res.statusCode = 200;
              res.setHeader('Content-Type', 'text/csv; charset=utf-8');
              res.setHeader('X-Csv-Path', CSV_RELATIVE_PATH);
              res.end(content);
            } catch (err) {
              res.statusCode = 500;
              res.setHeader('Content-Type', 'application/json');
              res.end(JSON.stringify({ error: String(err) }));
            }
            return;
          }

          if (req.method === 'PUT' || req.method === 'POST') {
            const chunks: Buffer[] = [];
            req.on('data', (chunk: Buffer) => chunks.push(chunk));
            req.on('end', () => {
              try {
                const body = Buffer.concat(chunks).toString('utf-8');
                fs.mkdirSync(path.dirname(csvFullPath), { recursive: true });
                const tmpPath = `${csvFullPath}.tmp`;
                lastWrittenByApp = Date.now();
                fs.writeFileSync(tmpPath, body, 'utf-8');
                fs.renameSync(tmpPath, csvFullPath);

                res.statusCode = 200;
                res.setHeader('Content-Type', 'application/json');
                res.end(
                  JSON.stringify({
                    ok: true,
                    path: CSV_RELATIVE_PATH,
                    savedAt: lastWrittenByApp,
                  })
                );
              } catch (err) {
                res.statusCode = 500;
                res.setHeader('Content-Type', 'application/json');
                res.end(JSON.stringify({ error: String(err) }));
              }
            });
            return;
          }

          next();
        }
      );
    },
  };
}

export default defineConfig({
  // Relative asset base so static builds work cleanly on any GitHub Pages subpath or custom domain
  base: './',
  plugins: [react(), csvSyncPlugin()],
  build: {
    rollupOptions: {
      output: {
        manualChunks: {
          three: ['three'],
          react: ['react', 'react-dom'],
        },
      },
    },
  },
  server: {
    port: 5173,
    open: false,
  },
});
