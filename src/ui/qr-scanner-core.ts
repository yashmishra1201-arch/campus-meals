export type QrScannerEngine = 'native' | 'zxing';

export type QrScannerStatus =
  | 'idle'
  | 'camera_starting'
  | 'point_at_qr'
  | 'verifying'
  | 'delivery_verified'
  | 'invalid_qr'
  | 'already_redeemed'
  | 'camera_unavailable';

export interface BarcodeDetectorLike {
  detect: (source: unknown) => Promise<Array<{ rawValue?: string }>>;
}

export interface BarcodeDetectorConstructorLike {
  new (opts: { formats: string[] }): BarcodeDetectorLike;
  getSupportedFormats?: () => Promise<string[]>;
}

export function normalizeDecodedQrToken(raw: string): string {
  return String(raw || '').trim();
}

export async function detectQrScannerEngine(
  win: { BarcodeDetector?: BarcodeDetectorConstructorLike } = {}
): Promise<QrScannerEngine> {
  const BD = win.BarcodeDetector;
  if (!BD) return 'zxing';
  if (typeof BD.getSupportedFormats === 'function') {
    try {
      const formats = await BD.getSupportedFormats();
      if (!formats.includes('qr_code')) return 'zxing';
    } catch {
      return 'zxing';
    }
  }
  return 'native';
}
