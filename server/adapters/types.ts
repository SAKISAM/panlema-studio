import type { DriveFileItem, ShareStatus } from '../../shared/types.js';

export class FriendlyError extends Error {
  public readonly statusCode: number;
  public readonly hint?: string;

  constructor(message: string, statusCode = 400, hint?: string) {
    super(message);
    this.name = 'FriendlyError';
    this.statusCode = statusCode;
    this.hint = hint;
  }
}

export interface VerifyAccountResult {
  ok: boolean;
  nickname: string;
  usedBytes: number;
  totalBytes: number;
  message: string;
}

export interface LinkCheckResult {
  status: ShareStatus;
  title?: string;
  message: string;
  httpStatus?: number;
}

export interface TransferResult {
  savedFolderId: string;
  savedFolderPath: string;
  savedFiles: DriveFileItem[];
  savedTopFids?: string[];
  title: string;
}

export interface CreateShareResult {
  shareUrl: string;
  passcode: string;
  title: string;
  shareId?: string;
}

export interface DownloadUrlResult {
  downloadUrl: string;
  headers: Record<string, string>;
  fileName?: string;
  sizeBytes?: number;
  md5?: string;
  refreshedCookie?: string;
}

export interface UploadProgressInfo {
  uploadedBytes: number;
  totalBytes: number;
  chunksDone: number;
  chunksTotal: number;
}
