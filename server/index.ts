import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import cors from 'cors';
import { initDatabase } from './db.js';
import { apiRouter } from './routes/api.js';
import { startShareMonitorScheduler } from './routes/sharesExtra.js';
import { cleanupOrphanTempPartFiles } from './services/crossTransferEngine.js';

// Prevent Node 20/24 Happy Eyeballs 250ms premature ETIMEDOUT on IPv4-only networks connecting to dual-stack CDNs
net.setDefaultAutoSelectFamilyAttemptTimeout?.(3000);

initDatabase();
const cleanedOrphans = cleanupOrphanTempPartFiles();
if (cleanedOrphans.removed > 0) {
  console.log(`[Panlema Studio] 启动自检：已清理 ${cleanedOrphans.removed} 个上次异常退出的临时中转残留 .part 文件`);
}

const SERVER_DIR = path.dirname(fileURLToPath(import.meta.url));

function resolveStaticDir(): string {
  const candidates: string[] = [];
  if (process.env.PANLEMA_STATIC_DIR) {
    candidates.push(path.resolve(process.env.PANLEMA_STATIC_DIR));
  }
  candidates.push(
    path.resolve(process.cwd(), 'dist'),
    // Packaged Electron app: Contents/Resources/app.asar.unpacked/dist-server/server -> Contents/Resources/dist
    path.resolve(SERVER_DIR, '..', '..', '..', 'dist'),
    // Built Node server: <repo>/dist-server/server -> <repo>/dist
    path.resolve(SERVER_DIR, '..', '..', 'dist'),
    // Dev tsx server: <repo>/server -> <repo>/dist
    path.resolve(SERVER_DIR, '..', 'dist')
  );

  const matchedWithIndex = candidates.find((dir) => fs.existsSync(path.join(dir, 'index.html')));
  if (matchedWithIndex) return matchedWithIndex;

  const matchedDir = candidates.find((dir) => fs.existsSync(dir));
  return matchedDir || candidates[0];
}

export function createApp() {
  const app = express();
  app.use(cors());
  app.use(express.json({ limit: '50mb' }));

  app.use('/api', apiRouter);

  // Serve built Vue SPA in production single-port & Electron desktop mode
  const distDir = resolveStaticDir();
  const indexHtmlPath = path.join(distDir, 'index.html');

  if (fs.existsSync(indexHtmlPath)) {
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
      res.sendFile(indexHtmlPath);
    });
  } else {
    console.warn(`[Panlema Studio] 未找到前端静态入口 (${indexHtmlPath})，仅提供 /api 接口`);
  }

  return app;
}

const PORT = Number(process.env.PORT || 3005);
const HOST = process.env.HOST || '127.0.0.1';
const app = createApp();

app.listen(PORT, HOST, () => {
  startShareMonitorScheduler();
  console.log(`\n🚀 盘了嘛工作台 (Panlema Studio) 服务已启动: http://${HOST}:${PORT}`);
  console.log(`   - API 健康检查: http://${HOST}:${PORT}/api/health`);
  console.log(`   - 静态资源目录: ${resolveStaticDir()}\n`);
});
