// QR codes as inline SVG, rendered on the server (no client library).
import qrcode from 'qrcode-generator';

/** A scalable SVG tag for `text`. `cell` only sets the intrinsic size; CSS sizes it on the page. */
export function qrSvg(text: string, cell = 4): string {
  const q = qrcode(0, 'M');
  q.addData(text);
  q.make();
  return q.createSvgTag({ cellSize: cell, margin: 2, scalable: true });
}
