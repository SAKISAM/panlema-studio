import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import cors from 'cors';
import { initDatabase } from './db.js';
import { apiRouter } from './routes/api.js';

initDatabase();

export function createApp() {
  const app = express();
  app.use(cors());
  app.use(express.json({ limit: '5mb' }));

  app.use('/api', apiRouter);

  // Serve built Vue SPA in production single-port & Electron desktop mode
  const distDir = process.env.PANLEME_STATIC_DIR
    ? path.resolve(process.env.PANLEME_STATIC_DIR)
    : path.resolve(process.cwd(), 'dist');

  if (fs.existsSync(distDir)) {
    app.use(
      express.static(distDir, {
        setHeaders(res, filePath) {
          if (filePath.endsWith('manifest.webmanifest')) {
            res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
          } else if (filePath.endsWith('sw.js')) {
            res.setHeader('Cache-Control', 'no-cache');
            res.setHeader('Service-Worker-Allowed', '/');
          }
        },
      })
    );
    app.get(/^(?!\/api).*/, (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  return app;
}

const PORT = Number(process.env.PORT || 3005);
const HOST = process.env.HOST || '127.0.0.1';
const app = createApp();

app.listen(PORT, HOST, () => {
  console.log(`\n🚀 盘了嘛工作台 (Panleme Studio) 服务已启动: http://${HOST}:${PORT}`);
  console.log(`   - API 健康检查: http://${HOST}:${PORT}/api/health\n`);
});
