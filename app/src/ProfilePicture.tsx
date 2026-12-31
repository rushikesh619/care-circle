// Settings → Profile: the account's picture (owner decisions, 31 December 2026). A photo from
// the gallery or the camera is fitted into a round frame by moving and zooming it; the browser
// then cuts out that square, shrinks it to 256 pixels and sends a small JPEG. The photo itself
// never leaves the device. Crop rules are in picture-rules.mts.
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { readResponse, type ApiRequest } from './api-response';
import type { User } from './auth-types';
import {
  MAX_ZOOM,
  MIN_ZOOM,
  PICTURE_MAX_BYTES,
  PICTURE_QUALITIES,
  PICTURE_SIDE,
  keyMove,
  moveCrop,
  photoProblem,
  saveProblem,
  sourceSquare,
  startCrop,
  toBase64,
  zoomCrop,
  type Crop,
} from './picture-rules.mts';
import { rememberPicture } from './picture-store';
import { safeHandler } from './safe-handler';
import { Avatar } from './ui/Avatar';
import { useConfirm } from './ui/Dialog';
import { FormDialog } from './ui/FormDialog';
import { Icon } from './ui/Icon';

type Props = {
  request: ApiRequest;
  account: User;
  busy: boolean;
  setBusy: (b: boolean) => void;
  onError: (message: string) => void;
  onAccount: (user: User) => void;
};

/** Opens a chosen file as a picture; null when the browser cannot read it as one. */
function openPhoto(file: File): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const address = URL.createObjectURL(file),
      photo = new Image();
    const done = (result: HTMLImageElement | null) => {
      URL.revokeObjectURL(address);
      resolve(result);
    };
    photo.onload = () => done(photo);
    photo.onerror = () => done(null);
    photo.src = address;
  });
}

const sizeOf = (photo: HTMLImageElement) => ({
  width: photo.naturalWidth,
  height: photo.naturalHeight,
});

function draw(canvas: HTMLCanvasElement, photo: HTMLImageElement, crop: Crop) {
  const context = canvas.getContext('2d');
  if (!context) return false;
  const from = sourceSquare(sizeOf(photo), crop);
  // A photo with see-through parts gets a white ground: JPEG has no transparency.
  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.imageSmoothingQuality = 'high';
  context.drawImage(
    photo,
    from.left,
    from.top,
    from.side,
    from.side,
    0,
    0,
    canvas.width,
    canvas.height,
  );
  return true;
}

const asJpeg = (canvas: HTMLCanvasElement, quality: number) =>
  new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));

/** The framed square as base64 JPEG, small enough for the server; null when it cannot be made. */
async function framedPicture(photo: HTMLImageElement, crop: Crop): Promise<string | null> {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = PICTURE_SIDE;
  if (!draw(canvas, photo, crop)) return null;
  for (const quality of PICTURE_QUALITIES) {
    const blob = await asJpeg(canvas, quality);
    if (blob && blob.type === 'image/jpeg' && blob.size <= PICTURE_MAX_BYTES)
      return toBase64(new Uint8Array(await blob.arrayBuffer()));
  }
  return null;
}

function CropDialog({
  photo,
  disabled,
  close,
  send,
  onError,
}: {
  photo: HTMLImageElement;
  disabled: boolean;
  close: () => void;
  send: (crop: Crop) => Promise<boolean>;
  onError: (message: string) => void;
}) {
  const [crop, setCrop] = useState<Crop>(startCrop);
  const canvas = useRef<HTMLCanvasElement>(null);
  // Fingers or the mouse on the frame, by pointer id, and how far apart two fingers were.
  const touches = useRef(new Map<number, { x: number; y: number }>()),
    spread = useRef(0);
  const size = sizeOf(photo);
  useEffect(() => {
    if (canvas.current) draw(canvas.current, photo, crop);
  }, [photo, crop]);

  const distance = () => {
    const [a, b] = [...touches.current.values()];
    return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
  };
  function down(e: PointerEvent<HTMLCanvasElement>) {
    e.currentTarget.setPointerCapture(e.pointerId);
    touches.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    spread.current = distance();
  }
  function move(e: PointerEvent<HTMLCanvasElement>) {
    const before = touches.current.get(e.pointerId);
    if (!before) return;
    touches.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const frame = e.currentTarget.getBoundingClientRect().width;
    if (touches.current.size === 1) {
      const dx = (e.clientX - before.x) / frame,
        dy = (e.clientY - before.y) / frame;
      setCrop((c) => moveCrop(size, c, dx, dy));
      return;
    }
    // Two fingers: moving them apart zooms in.
    const now = distance();
    if (spread.current > 0 && now > 0) {
      const factor = now / spread.current;
      setCrop((c) => zoomCrop(size, c, c.zoom * factor));
    }
    spread.current = now;
  }
  function up(e: PointerEvent<HTMLCanvasElement>) {
    touches.current.delete(e.pointerId);
    spread.current = distance();
  }
  function key(e: KeyboardEvent<HTMLCanvasElement>) {
    const moved = keyMove(size, crop, e.key, e.shiftKey);
    if (!moved) return;
    e.preventDefault();
    setCrop(moved);
  }
  return (
    <FormDialog
      heading="Position your picture"
      dirty
      close={close}
      send={() => send(crop)}
      confirmLabel="Save picture"
      disabled={disabled}
      onError={onError}
    >
      <p className="muted" id="picture-crop-help">
        Drag the photo to move it and use Zoom to bring it closer. What is inside the circle becomes
        your picture.
      </p>
      <div className="picture-crop">
        <canvas
          ref={canvas}
          className="picture-crop-frame"
          width={PICTURE_SIDE * 2}
          height={PICTURE_SIDE * 2}
          tabIndex={0}
          role="img"
          aria-label="Your photo in the round frame. Use the arrow keys to move it."
          aria-describedby="picture-crop-help"
          onPointerDown={down}
          onPointerMove={move}
          onPointerUp={up}
          onPointerCancel={up}
          onKeyDown={key}
        />
      </div>
      <label className="picture-zoom">
        Zoom
        <input
          type="range"
          min={MIN_ZOOM}
          max={MAX_ZOOM}
          step={0.05}
          value={crop.zoom}
          onChange={(e) => setCrop((c) => zoomCrop(size, c, Number(e.target.value)))}
        />
      </label>
    </FormDialog>
  );
}

export function ProfilePictureCard({ request, account, busy, setBusy, onError, onAccount }: Props) {
  const [photo, setPhoto] = useState<HTMLImageElement | null>(null),
    [problem, setProblem] = useState('');
  const gallery = useRef<HTMLInputElement>(null),
    camera = useRef<HTMLInputElement>(null);
  const { confirm, dialog } = useConfirm();
  const has = account.pictureVersion !== undefined;

  async function chosen(input: HTMLInputElement) {
    const file = input.files?.[0];
    // The same file can be chosen again after a refusal.
    input.value = '';
    if (!file) return;
    setProblem('');
    const opened = await openPhoto(file),
      why = photoProblem(opened ? sizeOf(opened) : null);
    if (why || !opened) return setProblem(why);
    setPhoto(opened);
  }
  async function save(crop: Crop) {
    if (!photo || busy) return false;
    setBusy(true);
    try {
      const image = await framedPicture(photo, crop);
      if (!image) {
        onError(saveProblem('FILE_TOO_LARGE'));
        return false;
      }
      const user = await readResponse(request, 'User', '/account/picture', {
        method: 'PUT',
        body: JSON.stringify({ image }),
      });
      // Shown from what was just sent; nobody has to wait for it to come back.
      if (user.pictureVersion !== undefined) rememberPicture(user.id, user.pictureVersion, image);
      onAccount({ ...account, ...user });
      return true;
    } catch (e) {
      onError(saveProblem(e instanceof Error ? e.message : ''));
      return false;
    } finally {
      setBusy(false);
    }
  }
  async function remove() {
    if (busy) return;
    const agreed = await confirm({
      title: 'Remove your picture?',
      message: 'Your care circles will see the first letter of your name instead.',
      confirmLabel: 'Remove picture',
      tone: 'danger',
    });
    if (!agreed) return;
    setBusy(true);
    try {
      const user = await readResponse(request, 'User', '/account/picture', { method: 'DELETE' });
      // The answer has no picture version; the one held here must go too.
      const { pictureVersion: _gone, ...rest } = account;
      onAccount({ ...rest, ...user });
    } catch {
      onError('Your picture could not be removed. Check your connection and try again.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <article className="card profile-picture">
      {dialog}
      <h2>Your picture</h2>
      <div className="profile-picture-row">
        <Avatar
          className="avatar-large"
          name={account.name}
          userId={account.id}
          pictureVersion={account.pictureVersion}
        />
        <p className="muted">
          Shown to the people in your care circles, and to a care circle&apos;s administrator when
          you ask to join. Without a picture they see the first letter of your name.
        </p>
      </div>
      <div className="actions">
        <button
          type="button"
          className="with-icon"
          disabled={busy}
          onClick={() => gallery.current?.click()}
        >
          <Icon name="image" size={18} />
          {has ? 'Change picture' : 'Choose a picture'}
        </button>
        <button
          type="button"
          className="with-icon take-photo"
          disabled={busy}
          onClick={() => camera.current?.click()}
        >
          <Icon name="camera" size={18} />
          Take a photo
        </button>
        {has && (
          <button type="button" disabled={busy} onClick={safeHandler(onError, remove)}>
            Remove picture
          </button>
        )}
      </div>
      <input
        ref={gallery}
        className="file-input"
        type="file"
        aria-label="Picture file"
        aria-hidden="true"
        tabIndex={-1}
        accept="image/*"
        onChange={safeHandler(onError, (e) => chosen(e.target))}
      />
      <input
        ref={camera}
        className="file-input"
        type="file"
        aria-label="Camera picture"
        aria-hidden="true"
        tabIndex={-1}
        accept="image/*"
        capture="user"
        onChange={safeHandler(onError, (e) => chosen(e.target))}
      />
      {problem && (
        <p className="field-error" role="alert">
          {problem}
        </p>
      )}
      {photo && (
        <CropDialog
          photo={photo}
          disabled={busy}
          close={() => setPhoto(null)}
          send={save}
          onError={onError}
        />
      )}
    </article>
  );
}
