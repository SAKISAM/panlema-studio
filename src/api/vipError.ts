export class VipRequiredError extends Error {
  readonly code = 'VIP_REQUIRED';
  readonly feature: string;

  constructor(message: string, feature = '') {
    super(message || '该功能为盘了嘛 VIP 升级版专属，请先输入 VIP 激活码解锁');
    this.name = 'VipRequiredError';
    this.feature = feature;
  }
}

export function isVipRequiredError(err: unknown): err is VipRequiredError {
  return (
    err instanceof VipRequiredError ||
    (typeof err === 'object' && err !== null && (err as any).code === 'VIP_REQUIRED')
  );
}

type VipHandler = (feature: string) => void;
let vipHandler: VipHandler | null = null;

export function registerVipRequiredHandler(handler: VipHandler): void {
  vipHandler = handler;
}

export function notifyVipRequired(feature: string): void {
  if (vipHandler) {
    vipHandler(feature);
  }
}
