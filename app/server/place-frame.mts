// The map of the place picker, in a closed-off frame (owner decisions 31 Dec 2026 and 2 Jan
// 2027; set-up proved on 2 Jan, docs/04 "Place search and the map frame"). Google's map code
// needs a looser browser policy than Ovi allows on its own pages, so it runs on a page of its
// own that is sandboxed without `allow-same-origin`: it cannot read the page that holds it,
// Ovi's saved data or its cookies, and it cannot connect to Ovi's API. The two pages talk by
// `postMessage` alone:
//   app   -> frame  {ovi: 'place-frame', type: 'show', latitude, longitude, zoom?}
//   frame -> app    {ovi: 'place-frame', type: 'loaded'}   its code runs: the app may send `show`
//                   {ovi: 'place-frame', type: 'ready'}    the map has drawn
//                   {ovi: 'place-frame', type: 'moved', latitude, longitude}
//                   {ovi: 'place-frame', type: 'failed', reason}
// The frame shows a map with a pin fixed at its middle; the person moves the map under the pin
// or taps a spot to bring it under the pin. `moved` is sent only for a position the person
// chose, never for one the app asked the frame to show. The frame holds no care data and does
// no searching: suggestions come from Ovi's server (places.mts).
import { randomBytes } from 'node:crypto';
import type { Express } from 'express';

export const PLACE_FRAME_PATH = '/place-frame';
/** What the app's page puts in the frame element's `sandbox` attribute; the frame's own policy
 * repeats it, so the page is closed off even when it is opened directly. The popups are for
 * Google's own "Terms" and "Report a map error" links. */
export const PLACE_FRAME_SANDBOX = 'allow-scripts allow-popups allow-popups-to-escape-sandbox';

/** The browser key for the map, or null when it is missing or does not look like a key. */
export function browserKey(env: NodeJS.ProcessEnv = process.env): string | null {
  const key = (env.GOOGLE_MAPS_BROWSER_KEY ?? '').trim();
  return /^[A-Za-z0-9_-]{30,100}$/.test(key) ? key : null;
}

/**
 * The frame's policy: what Google's guide asks for (a nonce-based strict policy) and nothing of
 * Ovi's. The frame may not connect to Ovi at all, and only Ovi's own pages may hold it.
 */
export function placeFramePolicy(nonce: string): string {
  const google = 'https://*.googleapis.com https://*.gstatic.com';
  return [
    "default-src 'none'",
    `script-src 'nonce-${nonce}' 'strict-dynamic' https: 'unsafe-eval' blob:`,
    `style-src 'nonce-${nonce}' https://fonts.googleapis.com`,
    `img-src ${google} https://*.google.com https://*.googleusercontent.com data:`,
    `connect-src ${google} https://*.google.com data: blob:`,
    'font-src https://fonts.gstatic.com',
    'worker-src blob:',
    'frame-src https://*.google.com',
    "base-uri 'none'",
    "form-action 'none'",
    "object-src 'none'",
    "frame-ancestors 'self'",
    'sandbox ' + PLACE_FRAME_SANDBOX,
  ].join('; ');
}

const STYLES = `html, body { height: 100%; margin: 0; }
body { position: relative; overflow: hidden; background: #e8eeee; font: 14px/1.4 system-ui, sans-serif; }
#map { position: absolute; inset: 0; }
.pin { position: absolute; left: 50%; top: 50%; width: 24px; height: 24px; margin: -30px 0 0 -14px; border-radius: 50% 50% 50% 0; background: #c62828; border: 2px solid #fff; box-shadow: 0 1px 4px rgba(0, 0, 0, 0.45); transform: rotate(-45deg); pointer-events: none; }
.pin::after { content: ''; position: absolute; left: 7px; top: 7px; width: 10px; height: 10px; border-radius: 50%; background: #fff; }
.shadow { position: absolute; left: 50%; top: 50%; width: 10px; height: 4px; margin: -2px 0 0 -5px; border-radius: 50%; background: rgba(0, 0, 0, 0.35); pointer-events: none; }
`;

// Runs inside the frame, beside Google's code. It trusts a message only when it comes from
// the page that holds the frame, and reads only the fields it knows.
const script = (key: string, nonce: string): string => `(() => {
  'use strict';
  const home = new URL(window.location.href).origin;
  const tell = (type, more) => {
    try {
      window.parent.postMessage({ ovi: 'place-frame', type, ...more }, home);
    } catch (_error) {
      // Nothing to tell it with.
    }
  };
  const onGlobe = (latitude, longitude) =>
    typeof latitude === 'number' &&
    typeof longitude === 'number' &&
    Number.isFinite(latitude) &&
    Number.isFinite(longitude) &&
    Math.abs(latitude) <= 90 &&
    Math.abs(longitude) <= 180;
  const near = (a, b) => Math.abs(a - b) < 0.0000005;
  // India as a whole, until the app says which place to show.
  let view = { latitude: 22.5, longitude: 79, zoom: 4 };
  let map = null;
  let failed = false;
  const fail = (reason) => {
    if (failed) return;
    failed = true;
    tell('failed', { reason });
  };
  const show = () => {
    if (!map) return;
    map.setCenter({ lat: view.latitude, lng: view.longitude });
    map.setZoom(view.zoom);
  };

  window.addEventListener('message', (event) => {
    if (event.source !== window.parent || event.origin !== home) return;
    const data = event.data;
    if (!data || data.ovi !== 'place-frame' || data.type !== 'show') return;
    if (!onGlobe(data.latitude, data.longitude)) return;
    const zoom = Number.isInteger(data.zoom) && data.zoom >= 3 && data.zoom <= 20 ? data.zoom : 17;
    view = { latitude: data.latitude, longitude: data.longitude, zoom };
    show();
  });
  window.gm_authFailure = () => fail('key');
  tell('loaded', {});

  async function start() {
    const { Map } = await window.google.maps.importLibrary('maps');
    map = new Map(document.getElementById('map'), {
      center: { lat: view.latitude, lng: view.longitude },
      zoom: view.zoom,
      disableDefaultUI: true,
      zoomControl: true,
      gestureHandling: 'greedy',
      clickableIcons: false,
    });
    let drew = false;
    map.addListener('tilesloaded', () => {
      if (drew) return;
      drew = true;
      tell('ready', {});
    });
    window.setTimeout(() => {
      if (!drew) fail('slow');
    }, 20000);
    // A tap brings that spot under the pin.
    map.addListener('click', (event) => {
      if (event.latLng) map.panTo(event.latLng);
    });
    map.addListener('idle', () => {
      const centre = map.getCenter();
      if (!centre) return;
      const latitude = centre.lat();
      const longitude = centre.lng();
      if (!onGlobe(latitude, longitude)) return;
      // The position the app asked for is not news; one the person moved to is.
      if (near(latitude, view.latitude) && near(longitude, view.longitude)) return;
      tell('moved', { latitude, longitude });
    });
  }

  window.oviPlaceFrameReady = () => {
    start().catch(() => fail('map'));
  };
  const code = document.createElement('script');
  code.nonce = ${JSON.stringify(nonce)};
  code.async = true;
  code.src =
    'https://maps.googleapis.com/maps/api/js?key=' +
    encodeURIComponent(${JSON.stringify(key)}) +
    '&v=weekly&loading=async&callback=oviPlaceFrameReady';
  code.addEventListener('error', () => fail('blocked'));
  document.head.append(code);
})();
`;

/** The frame's page: the map, a pin fixed at its middle, and Google's code. */
export function placeFramePage(key: string, nonce: string): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>Map</title>
<style nonce="${nonce}">${STYLES}</style>
</head>
<body>
<div id="map"></div>
<div class="shadow" aria-hidden="true"></div>
<div class="pin" aria-hidden="true"></div>
<script nonce="${nonce}">${script(key, nonce)}</script>
</body>
</html>`;
}

/**
 * Mounts the frame's page after the app's own security headers and replaces the ones that
 * differ. Returns whether it mounted: without a browser key there is no map.
 */
export function mountPlaceFrame(app: Express, env: NodeJS.ProcessEnv = process.env): boolean {
  const key = browserKey(env);
  if (!key) return false;
  app.get(PLACE_FRAME_PATH, (_req, res) => {
    const nonce = randomBytes(18).toString('base64');
    res.set('Cache-Control', 'no-store');
    res.set('X-Robots-Tag', 'noindex, nofollow');
    res.set('Content-Security-Policy', placeFramePolicy(nonce));
    // The page that holds the frame requires this of every frame it embeds.
    res.set('Cross-Origin-Embedder-Policy', 'require-corp');
    // Google checks the browser key against the address that asks; the origin alone is enough.
    res.set('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.type('html').send(placeFramePage(key, nonce));
  });
  return true;
}
