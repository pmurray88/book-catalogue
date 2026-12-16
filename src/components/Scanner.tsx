import { useEffect, useRef, useState } from "react";
import { BrowserMultiFormatReader, type IScannerControls } from "@zxing/browser";
import { BarcodeFormat, DecodeHintType } from "@zxing/library";

/** Live camera barcode scanner for ISBN (EAN-13) barcodes. Calls onScan once per distinct code. */
export default function Scanner({ onScan }: { onScan: (code: string) => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [error, setError] = useState<string | null>(null);
  const last = useRef<string | null>(null);
  const handler = useRef(onScan);
  handler.current = onScan;

  useEffect(() => {
    const hints = new Map();
    hints.set(DecodeHintType.POSSIBLE_FORMATS, [BarcodeFormat.EAN_13]);
    // Slower per frame but much better on glossy, curved or small barcodes.
    hints.set(DecodeHintType.TRY_HARDER, true);
    const reader = new BrowserMultiFormatReader(hints, { delayBetweenScanAttempts: 150 });
    let controls: IScannerControls | undefined;
    let cancelled = false;

    reader
      .decodeFromConstraints({ video: { facingMode: "environment", width: { ideal: 1920 }, height: { ideal: 1080 } } }, video.current!, (result) => {
        const code = result?.getText();
        // Book barcodes start 978 or 979; ignore price add-ons and other EANs.
        if (code && /^97[89]\d{10}$/.test(code) && code !== last.current) {
          last.current = code;
          navigator.vibrate?.(60);
          handler.current(code);
        }
      })
      .then((c) => {
        if (cancelled) c.stop();
        else controls = c;
      })
      .catch((e: Error) => {
        setError(
          e.name === "NotAllowedError"
            ? "Camera access was blocked. Allow the camera in your browser settings, or type the ISBN below."
            : "Couldn't start the camera. Type the ISBN below instead.",
        );
      });

    return () => {
      cancelled = true;
      controls?.stop();
    };
  }, []);

  if (error) return <p className="notice">{error}</p>;
  return (
    <div className="scanner">
      <video ref={video} muted playsInline aria-label="Camera view for scanning a barcode" />
      <div className="scanner-guide" aria-hidden="true" />
      <p className="scanner-hint">Point the camera at the barcode on the back of the book</p>
    </div>
  );
}
