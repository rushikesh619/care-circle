// The QR code of an invitation link (UI/UX step 23), and the picture saved from it. Pure rules,
// tested in tests/invite-qr.test.mjs; the screen part is InviteQr.tsx.
import { INVITE_CODE_LENGTH } from './join-rules.mts';
import { qrMatrix } from './qr-matrix.mjs';
import { inviteLink } from './team-rules.mts';

export type QrMatrix = ReturnType<typeof qrMatrix>;

const codePattern = new RegExp('^[A-Za-z0-9_-]{' + INVITE_CODE_LENGTH + '}$');

/**
 * The QR code of this app's link for an invitation code. Only an invitation link of this app
 * is ever encoded: a code of the right form, on this app's own address over https (or http on
 * this computer, for development). Anything else is refused, so the code cannot be made to
 * point somewhere else.
 */
export function inviteQr(origin: string, code: string): QrMatrix {
  const site = new URL(origin);
  const local = site.hostname === 'localhost' || site.hostname === '127.0.0.1';
  if (
    !codePattern.test(code) ||
    site.origin !== origin.replace(/\/+$/, '') ||
    !(site.protocol === 'https:' || (site.protocol === 'http:' && local))
  )
    throw new Error('Invalid invitation link');
  return qrMatrix(inviteLink(site.origin, code));
}

/** The file name of a saved invitation picture: no name, no code. */
export const QR_IMAGE_NAME = 'care-circle-invitation.png';

export type QrImageLayout = {
  /** Pixels per module. */
  scale: number;
  width: number;
  height: number;
  /** Where the code's square starts, and its side. */
  codeTop: number;
  codeSide: number;
  /** Where the two lines of text under it sit (their baselines). */
  titleY: number;
  noteY: number;
};

/**
 * The saved picture: the QR code on white, big enough to scan from a printed page or another
 * screen (at least 8 pixels per module and 400 pixels across), with two lines under it.
 */
export function qrImageLayout(size: number): QrImageLayout {
  const scale = Math.max(8, Math.ceil(400 / size));
  const codeSide = size * scale;
  return {
    scale,
    width: codeSide,
    height: codeSide + 112,
    codeTop: 0,
    codeSide,
    titleY: codeSide + 40,
    noteY: codeSide + 80,
  };
}

/** The two lines under the code in the saved picture. They name no person and no circle. */
export function qrImageText(productName: string): { title: string; note: string } {
  return {
    title: 'Scan to join the care circle on ' + productName,
    note: 'Each request is approved by the care circle’s administrator.',
  };
}
