import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

function readPackageVersion(): string {
  const otaEnvVer = String(process.env.PANLEMA_OTA_VERSION || '').trim().replace(/^[vV]/, '');
  if (otaEnvVer) {
    return otaEnvVer;
  }
  const dir = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.resolve(dir, '../../package.json'),
    path.resolve(dir, '../../../package.json'),
    path.resolve(process.cwd(), 'package.json'),
  ];

  for (const candidate of candidates) {
    try {
      if (!fs.existsSync(candidate)) continue;
      const parsed = JSON.parse(fs.readFileSync(candidate, 'utf-8')) as {
        name?: string;
        version?: string;
      };
      if (
        parsed?.version &&
        (!parsed.name || parsed.name === 'panlema-studio' || parsed.name === 'panlema-studio-ota')
      ) {
        return String(parsed.version).trim();
      }
      } catch {
      // try next candidate
    }
  }
  return '1.0.4';
}

export const APP_VERSION = readPackageVersion();
