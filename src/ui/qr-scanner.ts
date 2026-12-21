import { BrowserQRCodeReader, type IScannerControls } from '@zxing/browser';
import {
  detectQrScannerEngine,
  normalizeDecodedQrToken,
  type BarcodeDetectorConstructorLike,
  type BarcodeDetectorLike,
  type QrScannerEngine,
  type QrScannerStatus,
} from './qr-scanner-core.js';

export {
  detectQrScannerEngine,
  normalizeDecodedQrToken,
  type BarcodeDetectorConstructorLike,
  type BarcodeDetectorLike,
  type QrScannerEngine,
  type QrScannerStatus,
};

export interface CameraQrSession {
  engine: QrScannerEngine;
  stop: () => void;
}

export async function startCameraQrScanner(opts: {
  video: HTMLVideoElement;
  onToken: (token: string, engine: QrScannerEngine) => void | Promise<void>;
  onState?: (status: QrScannerStatus, message?: string) => void;
  win?: { BarcodeDetector?: BarcodeDetectorConstructorLike };
  mediaDevices?: Pick<MediaDevices, 'getUserMedia'>;
  createZxingReader?: () => {
    decodeFromVideoElement: (
      video: HTMLVideoElement,
      cb: (result: { getText: () => string } | undefined, err?: unknown) => void
    ) => Promise<IScannerControls>;
  };
}): Promise<CameraQrSession> {
  const mediaDevices = opts.mediaDevices ?? (typeof navigator !== 'undefined' ? navigator.mediaDevices : undefined);
  if (!mediaDevices?.getUserMedia) {
    opts.onState?.('camera_unavailable', 'Camera unavailable in this browser; use manual QR token entry.');
    throw new Error('CAMERA_UNAVAILABLE');
  }

  opts.onState?.('camera_starting', 'Camera starting…');

  let stream: MediaStream;
  try {
    stream = await mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
  } catch (err) {
    opts.onState?.('camera_unavailable', 'Camera unavailable or permission denied; use manual QR token entry.');
    throw err;
  }

  let stopped = false;
  let handledToken = false;
  let nativeTimer: number | null = null;
  let zxingControls: IScannerControls | null = null;

  const stop = () => {
    if (stopped) return;
    stopped = true;
    if (nativeTimer !== null) {
      window.clearInterval(nativeTimer);
      nativeTimer = null;
    }
    if (zxingControls) {
      try {
        zxingControls.stop();
      } catch {
        // ignore stop errors
      }
      zxingControls = null;
    }
    try {
      stream.getTracks().forEach((t) => t.stop());
    } catch {
      // ignore track errors
    }
    opts.video.srcObject = null;
    opts.video.style.display = 'none';
  };

  try {
    opts.video.srcObject = stream;
    opts.video.style.display = 'block';
    await opts.video.play();
    if (stopped) {
      stop();
      return { engine: 'native', stop };
    }

    const winObj =
      opts.win ??
      (typeof window !== 'undefined'
        ? (window as unknown as { BarcodeDetector?: BarcodeDetectorConstructorLike })
        : {});
    const engine = await detectQrScannerEngine(winObj);

    const handleDecoded = (raw: string) => {
      if (stopped || handledToken) return;
      const token = normalizeDecodedQrToken(raw);
      if (!token) return;
      handledToken = true;
      stop();
      void opts.onToken(token, engine);
    };

    if (engine === 'native' && winObj.BarcodeDetector) {
      const detector = new winObj.BarcodeDetector({ formats: ['qr_code'] });
      opts.onState?.('point_at_qr', 'Point at QR code (Native scanner)');
      nativeTimer = window.setInterval(async () => {
        if (stopped || handledToken || opts.video.style.display === 'none') {
          stop();
          return;
        }
        try {
          const codes = await detector.detect(opts.video);
          if (codes.length > 0 && codes[0].rawValue) {
            handleDecoded(codes[0].rawValue);
          }
        } catch {
          // ignore transient frame decode errors
        }
      }, 400);
      return { engine: 'native', stop };
    }

    opts.onState?.('point_at_qr', 'Point at QR code (ZXing scanner)');
    const reader = opts.createZxingReader
      ? opts.createZxingReader()
      : new BrowserQRCodeReader(undefined, { delayBetweenScanAttempts: 250 });
    zxingControls = await reader.decodeFromVideoElement(opts.video, (result) => {
      if (result) {
        handleDecoded(result.getText());
      }
    });
    if (stopped && zxingControls) {
      zxingControls.stop();
      zxingControls = null;
    }
    return { engine: 'zxing', stop };
  } catch (err) {
    stop();
    opts.onState?.('camera_unavailable', 'Unable to start QR scanner; use manual QR token entry.');
    throw err;
  }
}
