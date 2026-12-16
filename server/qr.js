import QRCode from 'qrcode';

const QUIET_ZONE = 4;

/**
 * Render text as an inline SVG QR code: one path, crisp edges, four-module quiet zone.
 * Error correction M keeps the code easy to scan from a phone held at arm's length.
 */
export function renderQrSvg(text, { label } = {}) {
  const qr = QRCode.create(text, { errorCorrectionLevel: 'M' });
  const size = qr.modules.size;
  const data = qr.modules.data;
  const total = size + QUIET_ZONE * 2;
  let d = '';
  for (let y = 0; y < size; y++) {
    let x = 0;
    while (x < size) {
      if (!data[y * size + x]) {
        x++;
        continue;
      }
      const start = x;
      while (x < size && data[y * size + x]) x++;
      d += `M${start + QUIET_ZONE} ${y + QUIET_ZONE}h${x - start}v1h-${x - start}z`;
    }
  }
  const safeLabel = String(label ?? 'UPI payment QR code').replace(/[<>&"]/g, '');
  return (
    `<svg class="qr-svg" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" role="img" aria-label="${safeLabel}" shape-rendering="crispEdges" data-qr-modules="${size}">` +
    `<rect width="${total}" height="${total}" fill="#ffffff"/>` +
    `<path d="${d}" fill="#25160F"/></svg>`
  );
}
