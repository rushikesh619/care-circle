// The QR code of an invitation link (UI/UX step 23; owner decision 27 Dec 2026: shown on
// screen, and "Save as image" to print or send). Someone standing next to the administrator
// scans it with the phone's camera and the app opens on "Join circle". It is drawn on the
// device; nothing is fetched. Rules in invite-qr.mts.
import { useMemo, useState } from 'react';
import { useWording } from './app-mode-store';
import {
  QR_IMAGE_NAME,
  inviteQr,
  qrImageLayout,
  qrImageText,
  type QrMatrix,
} from './invite-qr.mts';
import { Icon } from './ui/Icon';

/** Draws the picture that "Save as image" saves: the code on white, two lines under it. */
function drawPicture(qr: QrMatrix, productName: string): Promise<Blob> {
  const layout = qrImageLayout(qr.size),
    text = qrImageText(productName);
  const canvas = document.createElement('canvas');
  canvas.width = layout.width;
  canvas.height = layout.height;
  const pen = canvas.getContext('2d');
  if (!pen) return Promise.reject(new Error('Drawing is not available here.'));
  pen.fillStyle = '#ffffff';
  pen.fillRect(0, 0, layout.width, layout.height);
  pen.fillStyle = '#172d35';
  for (const [col, row] of qr.cells)
    pen.fillRect(
      col * layout.scale,
      layout.codeTop + row * layout.scale,
      layout.scale,
      layout.scale,
    );
  pen.textAlign = 'center';
  pen.font = '600 22px system-ui, sans-serif';
  pen.fillText(text.title, layout.width / 2, layout.titleY, layout.width - 32);
  pen.fillStyle = '#566773';
  pen.font = '18px system-ui, sans-serif';
  pen.fillText(text.note, layout.width / 2, layout.noteY, layout.width - 32);
  return new Promise((resolve, reject) =>
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error('The picture could not be made.'))),
      'image/png',
    ),
  );
}

export function InviteQr({ origin, code }: { origin: string; code: string }) {
  const wording = useWording();
  const [said, setSaid] = useState('');
  const qr = useMemo(() => {
    try {
      return inviteQr(origin, code);
    } catch {
      return null;
    }
  }, [origin, code]);
  if (!qr) return null;
  async function save(matrix: QrMatrix) {
    setSaid('');
    try {
      const url = URL.createObjectURL(await drawPicture(matrix, wording.productName));
      try {
        const a = document.createElement('a');
        a.href = url;
        a.download = QR_IMAGE_NAME;
        a.click();
      } finally {
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
      setSaid('Picture saved. Anyone who scans it can ask to join, so send it privately.');
    } catch {
      setSaid('The picture could not be saved here. Show the code on this screen instead.');
    }
  }
  return (
    <figure className="invite-qr">
      <svg
        role="img"
        aria-label="Invitation QR code"
        viewBox={`0 0 ${qr.size} ${qr.size}`}
        width="200"
        height="200"
        shapeRendering="crispEdges"
      >
        <rect width={qr.size} height={qr.size} fill="#fff" />
        <path d={qr.path} fill="#000" />
      </svg>
      <figcaption>Someone next to you can scan this with their phone camera.</figcaption>
      <button type="button" className="with-icon" onClick={() => void save(qr)}>
        <Icon name="image" size={18} />
        Save as image
      </button>
      {said && (
        <p className="muted" role="status">
          {said}
        </p>
      )}
    </figure>
  );
}
