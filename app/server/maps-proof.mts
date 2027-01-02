// Test pages for one question (owner decision, 2 Jan 2027): can Google's map run inside Ovi
// without Ovi giving up its own-files-only browser policy? The plan is a closed-off frame: the
// map's page has its own, looser policy and is sandboxed without `allow-same-origin`, so Google's
// code cannot read the page around it, Ovi's saved data or its cookies, and can only post a small
// message to the page that holds it. This has to be seen working in Chrome, Safari and Firefox
// with a real key before the place picker is built on it.
//
// Nothing here is part of the app: the pages hold no care data, read nothing from the database
// and are mounted only on explicit opt-in (MAPS_PROOF_ENABLED=true with a key, never in
// production). Remove this module once the proof is recorded.
import { randomBytes } from 'node:crypto';
import type { Express, Response } from 'express';
import { appEnv } from './app-env.mts';

export const PROOF_PATH = '/internal/maps-proof';

/** The browser key, or null when it is missing or does not look like a key. */
export function mapsKey(env: NodeJS.ProcessEnv = process.env): string | null {
  const key = (env.GOOGLE_MAPS_BROWSER_KEY ?? '').trim();
  return /^[A-Za-z0-9_-]{30,100}$/.test(key) ? key : null;
}

/** Mounted only when asked for, with a usable key, and never in production. */
export const proofEnabled = (env: NodeJS.ProcessEnv = process.env): boolean =>
  env.MAPS_PROOF_ENABLED === 'true' && mapsKey(env) !== null && appEnv(env) !== 'production';

export type ProofCase = {
  id: string;
  label: string;
  /** Whether the page around the frame keeps Ovi's `Cross-Origin-Embedder-Policy`. */
  hostEmbedder: boolean;
  /** The frame's own `Cross-Origin-Embedder-Policy`; `none` sends no such header. */
  frameEmbedder: 'require-corp' | 'credentialless' | 'none';
  /** Closed off: sandboxed without `allow-same-origin`. Open is a control, never a design. */
  closed: boolean;
};

// Case 1 is the plan. The others say what to change if it fails: 2 passes where 1 fails means
// the frame needs the credentialless embedder rule; 3 passes where 1 and 2 fail means the
// embedder rule itself is in the way; 4 passes where 3 fails means closing the frame off is in
// the way, and the picker needs a web address of its own; 4 fails means the key or its set-up.
const PLAN: ProofCase = {
  id: '1',
  label: 'Closed frame, strict embedding (the plan)',
  hostEmbedder: true,
  frameEmbedder: 'require-corp',
  closed: true,
};
export const PROOF_CASES: readonly ProofCase[] = [
  PLAN,
  {
    id: '2',
    label: 'Closed frame, credentialless embedding',
    hostEmbedder: true,
    frameEmbedder: 'credentialless',
    closed: true,
  },
  {
    id: '3',
    label: 'Closed frame, no embedding rule (control)',
    hostEmbedder: false,
    frameEmbedder: 'none',
    closed: true,
  },
  {
    id: '4',
    label: 'Open frame, no embedding rule (control, never a design)',
    hostEmbedder: false,
    frameEmbedder: 'none',
    closed: false,
  },
];

export const proofCase = (id: unknown): ProofCase => PROOF_CASES.find((x) => x.id === id) ?? PLAN;

const SANDBOX = 'allow-scripts allow-popups allow-popups-to-escape-sandbox';

/**
 * Ovi's own policy with one change: it may hold frames of its own pages. Everything else, the
 * script rule included, stays as the app sends it.
 */
export function allowOwnFrames(policy: string): string {
  const rules = policy
    .split(';')
    .map((rule) => rule.trim())
    .filter(Boolean);
  const at = rules.findIndex((rule) => rule === 'frame-src' || rule.startsWith('frame-src '));
  if (at === -1) rules.push("frame-src 'self'");
  else rules[at] = "frame-src 'self'";
  return rules.join(';');
}

/**
 * The frame's policy: what Google's guide asks for (nonce-based strict policy), and nothing of
 * Ovi's. The frame may not connect to Ovi at all, and only Ovi's own pages may hold it.
 */
export function framePolicy(nonce: string, closed: boolean): string {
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
    ...(closed ? ['sandbox ' + SANDBOX] : []),
  ].join('; ');
}

const HOST_STYLES = `body { margin: 0; font: 16px/1.5 system-ui, sans-serif; color: #10201f; background: #f4f7f7; }
main { max-width: 720px; margin: 0 auto; padding: 16px; }
h1 { font-size: 1.4rem; margin: 0 0 8px; }
h2 { font-size: 1.1rem; margin: 24px 0 8px; }
nav ol { padding-left: 20px; margin: 8px 0; }
nav a[aria-current] { font-weight: 700; }
.proof-frame { width: 100%; height: 520px; border: 1px solid #9fb3b1; border-radius: 8px; background: #fff; }
#results, #problems { list-style: none; padding: 0; margin: 0; }
#results li, #problems li { padding: 6px 8px; border-bottom: 1px solid #d7e0df; overflow-wrap: anywhere; }
#results li[data-state='ok'] { background: #e3f4ea; }
#results li[data-state='bad'], #problems li[data-state='bad'] { background: #fbe6e3; }
#results li[data-state='none'] { background: #fdf3d8; }
#report { width: 100%; box-sizing: border-box; font: 13px/1.4 ui-monospace, monospace; }
button { font: inherit; padding: 8px 14px; margin-top: 8px; }
`;

// Runs under Ovi's real policy (own scripts only). It trusts nothing from the frame: a message
// counts only if it comes from this frame's window and origin, and only its known fields are read.
const HOST_SCRIPT = `(() => {
  'use strict';
  const body = document.body;
  const caseId = body.dataset.case || '1';
  const closed = body.dataset.closed === 'true';
  const steps = [
    ['frame', "The frame opened and its own code ran"],
    ['parent', 'The frame cannot read the page around it'],
    ['storage', "The frame cannot read Ovi's saved data"],
    ['cookies', "The frame cannot read Ovi's cookies"],
    ['script', "Google's map code loaded"],
    ['tiles', 'The map drew'],
    ['suggestions', 'Suggestions came back for a test search'],
    ['details', 'The chosen place came back with its id and position'],
    ['pin', 'The pin position reached this page'],
  ];
  const known = new Set(steps.map((step) => step[0]));
  const isolation = new Set(['parent', 'storage', 'cookies']);
  const results = new Map();
  const problems = [];
  const list = document.getElementById('results');
  const problemList = document.getElementById('problems');
  const report = document.getElementById('report');
  let timedOut = false;

  const word = (name) => {
    const result = results.get(name);
    if (!result) return timedOut ? 'no answer' : 'waiting';
    return result.ok ? 'yes' : 'NO';
  };
  const draw = () => {
    list.replaceChildren(
      ...steps.map(([name, label]) => {
        const result = results.get(name);
        const item = document.createElement('li');
        item.dataset.state = result ? (result.ok ? 'ok' : 'bad') : timedOut ? 'none' : 'wait';
        item.textContent =
          label + ': ' + word(name) + (result && result.detail ? ' (' + result.detail + ')' : '');
        return item;
      }),
    );
    problemList.replaceChildren(
      ...(problems.length ? problems : ['None so far']).map((text) => {
        const item = document.createElement('li');
        if (problems.length) item.dataset.state = 'bad';
        item.textContent = text;
        return item;
      }),
    );
    report.value = [
      'Ovi map proof, case ' + caseId + ': ' + (body.dataset.label || ''),
      'Browser: ' + navigator.userAgent,
      ...steps.map(([name]) => {
        const result = results.get(name);
        return name + ': ' + word(name) + (result && result.detail ? ' (' + result.detail + ')' : '');
      }),
      'Problems: ' + (problems.length ? problems.join(' | ') : 'none'),
    ].join('\\n');
  };

  const frame = document.createElement('iframe');
  frame.title = 'Map test frame';
  frame.className = 'proof-frame';
  if (closed) frame.setAttribute('sandbox', body.dataset.sandbox || 'allow-scripts');
  frame.src = '/internal/maps-proof/frame?case=' + encodeURIComponent(caseId);

  window.addEventListener('message', (event) => {
    if (event.source !== frame.contentWindow) return;
    if (event.origin !== (closed ? 'null' : window.location.origin)) return;
    const data = event.data;
    if (!data || data.source !== 'ovi-maps-proof') return;
    if (typeof data.step !== 'string' || typeof data.ok !== 'boolean') return;
    const detail = typeof data.detail === 'string' ? data.detail.slice(0, 300) : '';
    const open = !closed && !data.ok && isolation.has(data.step);
    if (known.has(data.step))
      results.set(data.step, { ok: data.ok, detail: open ? 'expected in this control' : detail });
    else if (problems.length < 20) {
      const text = data.step.slice(0, 20) + ': ' + detail;
      if (!problems.includes(text)) problems.push(text);
    }
    draw();
  });

  document.getElementById('copy').addEventListener('click', () => {
    report.select();
    if (navigator.clipboard) navigator.clipboard.writeText(report.value).catch(() => {});
  });
  window.setTimeout(() => {
    timedOut = true;
    draw();
  }, 30000);
  draw();
  document.getElementById('frame-slot').append(frame);
})();
`;

const page = (head: string, bodyAttributes: string, body: string): string => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>Ovi map proof</title>
${head}
</head>
<body${bodyAttributes}>
${body}
</body>
</html>`;

/** The page around the frame. It loads only Ovi's own files, exactly as the app does. */
export function hostPage(proof: ProofCase): string {
  const links = PROOF_CASES.map(
    (x) =>
      `<li><a href="${PROOF_PATH}?case=${x.id}"${x.id === proof.id ? ' aria-current="page"' : ''}>${x.label}</a></li>`,
  ).join('\n');
  return page(
    `<link rel="stylesheet" href="${PROOF_PATH}/host.css">`,
    ` data-case="${proof.id}" data-closed="${String(proof.closed)}" data-label="${proof.label}" data-sandbox="${SANDBOX}"`,
    `<main>
<h1>Ovi map proof</h1>
<p>A test page, not part of the app. It holds no care data. It checks whether Google's map
works inside a closed-off frame while this page keeps Ovi's own-files-only policy.</p>
<nav aria-label="Test cases"><ol>
${links}
</ol></nav>
<h2>Case ${proof.id}: ${proof.label}</h2>
<p>Wait for the results, then drag the map and type a place in the search box. The pin
position below should change as the map moves.</p>
<div id="frame-slot"></div>
<h2>Results</h2>
<ul id="results"></ul>
<h2>Problems the frame reported</h2>
<ul id="problems"></ul>
<h2>Send these results</h2>
<textarea id="report" readonly rows="14" aria-label="Results as text"></textarea>
<button id="copy" type="button">Copy results</button>
</main>
<script src="${PROOF_PATH}/host.js"></script>`,
  );
}

const FRAME_STYLES = `body { margin: 0; font: 16px/1.4 system-ui, sans-serif; color: #10201f; }
.search { padding: 8px; }
.search label { display: block; font-size: 0.85rem; margin-bottom: 4px; }
.search input { width: 100%; box-sizing: border-box; font: inherit; padding: 8px; }
#choices { list-style: none; margin: 4px 0 0; padding: 0; }
#choices button { display: block; width: 100%; text-align: left; font: inherit; padding: 8px; border: 0; border-bottom: 1px solid #d7e0df; background: #fff; }
.map-box { position: relative; height: 320px; }
#map { position: absolute; inset: 0; background: #e8eeee; }
.pin { position: absolute; left: 50%; top: 50%; width: 22px; height: 22px; margin: -22px 0 0 -11px; border-radius: 50% 50% 50% 0; background: #c62828; border: 2px solid #fff; transform: rotate(-45deg); pointer-events: none; }
#status { margin: 0; padding: 8px; font-size: 0.85rem; }
`;

// Runs inside the frame, beside Google's code. Everything it tells the page around it goes
// through one function, as a step name, yes or no, and a short text.
const frameScript = (key: string, nonce: string): string => `(() => {
  'use strict';
  const home = new URL(window.location.href).origin;
  const short = (value) => String(value == null ? '' : value).split('?')[0].slice(0, 300);
  const tell = (step, ok, detail) => {
    try {
      window.parent.postMessage({ source: 'ovi-maps-proof', step, ok, detail: short(detail) }, home);
    } catch (_error) {
      // Nothing to tell it with.
    }
  };
  const blocked = (read) => {
    try {
      read();
      return false;
    } catch (_error) {
      return true;
    }
  };
  const reason = (error) => (error && error.message ? error.message : String(error));
  const status = document.getElementById('status');
  const say = (text) => {
    status.textContent = text;
  };

  tell('frame', true, 'origin ' + window.origin);
  tell('parent', blocked(() => window.parent.document.title), '');
  tell('storage', blocked(() => window.localStorage.length), '');
  tell('cookies', blocked(() => document.cookie), '');

  document.addEventListener('securitypolicyviolation', (event) => {
    tell('policy', false, event.effectiveDirective + ' blocked ' + (event.blockedURI || 'inline'));
  });
  window.addEventListener('error', (event) => tell('error', false, event.message || 'error'));
  window.addEventListener('unhandledrejection', (event) => tell('error', false, reason(event.reason)));
  window.gm_authFailure = () => tell('key', false, 'Google refused the key for this address');

  async function start() {
    const maps = window.google.maps;
    const { Map } = await maps.importLibrary('maps');
    const map = new Map(document.getElementById('map'), {
      center: { lat: 19.9975, lng: 73.7898 },
      zoom: 12,
      disableDefaultUI: true,
      zoomControl: true,
      gestureHandling: 'greedy',
      clickableIcons: false,
    });
    let drew = false;
    map.addListener('tilesloaded', () => {
      if (drew) return;
      drew = true;
      tell('tiles', true, '');
    });
    window.setTimeout(() => {
      if (!drew) tell('tiles', false, 'no map picture after 20 seconds');
    }, 20000);
    map.addListener('idle', () => {
      const centre = map.getCenter();
      if (centre) tell('pin', true, centre.lat().toFixed(5) + ', ' + centre.lng().toFixed(5));
    });

    const places = await maps.importLibrary('places');
    let token = new places.AutocompleteSessionToken();
    const suggest = async (input) => {
      const answer = await places.AutocompleteSuggestion.fetchAutocompleteSuggestions({
        input,
        sessionToken: token,
        includedRegionCodes: ['in'],
      });
      return answer.suggestions.filter((suggestion) => suggestion.placePrediction);
    };
    const choose = async (prediction) => {
      const place = prediction.toPlace();
      await place.fetchFields({ fields: ['displayName', 'formattedAddress', 'location'] });
      token = new places.AutocompleteSessionToken();
      if (place.location) {
        map.setCenter(place.location);
        map.setZoom(16);
      }
      say((place.displayName || 'Place') + ': ' + (place.formattedAddress || 'no address'));
      return place;
    };

    try {
      const found = await suggest('Apollo Hospital Nashik');
      tell('suggestions', found.length > 0, found.length + ' suggestions');
      if (found.length > 0) {
        const place = await choose(found[0].placePrediction);
        tell('details', Boolean(place.id && place.location), place.id ? '' : 'no place id');
      } else tell('details', false, 'nothing to choose');
    } catch (error) {
      tell('suggestions', false, reason(error));
      tell('details', false, 'not tried');
    }

    const input = document.getElementById('query');
    const choices = document.getElementById('choices');
    let timer = 0;
    let latest = 0;
    input.addEventListener('input', () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(async () => {
        const text = input.value.trim();
        const mine = ++latest;
        if (text.length < 3) {
          choices.replaceChildren();
          return;
        }
        try {
          const found = await suggest(text);
          if (mine !== latest) return;
          choices.replaceChildren(
            ...found.slice(0, 5).map((suggestion) => {
              const item = document.createElement('li');
              const button = document.createElement('button');
              button.type = 'button';
              button.textContent = suggestion.placePrediction.text.toString();
              button.addEventListener('click', () => {
                choices.replaceChildren();
                choose(suggestion.placePrediction).catch((error) => tell('error', false, reason(error)));
              });
              item.append(button);
              return item;
            }),
          );
        } catch (error) {
          tell('error', false, reason(error));
        }
      }, 300);
    });
  }

  window.oviMapsReady = () => {
    start().catch((error) => tell('error', false, reason(error)));
  };
  const script = document.createElement('script');
  script.nonce = ${JSON.stringify(nonce)};
  script.async = true;
  script.src =
    'https://maps.googleapis.com/maps/api/js?key=' +
    encodeURIComponent(${JSON.stringify(key)}) +
    '&v=weekly&loading=async&callback=oviMapsReady';
  script.addEventListener('load', () => tell('script', true, ''));
  script.addEventListener('error', () => tell('script', false, 'blocked or could not be fetched'));
  document.head.append(script);
})();
`;

/** The frame's page: a search box, the map with a pin fixed at its middle, and Google's code. */
export function framePage(key: string, nonce: string): string {
  return page(
    `<style nonce="${nonce}">${FRAME_STYLES}</style>`,
    '',
    `<div class="search">
<label for="query">Search for a place</label>
<input id="query" type="search" autocomplete="off" placeholder="Type at least 3 letters">
<ul id="choices"></ul>
</div>
<div class="map-box"><div id="map"></div><div class="pin" aria-hidden="true"></div></div>
<p id="status">Move the map so the pin sits on the place.</p>
<script nonce="${nonce}">${frameScript(key, nonce)}</script>`,
  );
}

const unlisted = (res: Response): void => {
  res.set('Cache-Control', 'no-store');
  res.set('X-Robots-Tag', 'noindex, nofollow');
};

/**
 * Mounts the test pages after the app's own security headers, so each page starts from what
 * the app really sends and changes only what its case says. Returns whether it mounted.
 */
export function mountMapsProof(app: Express, env: NodeJS.ProcessEnv = process.env): boolean {
  const key = mapsKey(env);
  if (!key || !proofEnabled(env)) return false;
  app.get(PROOF_PATH, (req, res) => {
    const proof = proofCase(req.query.case);
    const own = res.getHeader('Content-Security-Policy');
    unlisted(res);
    res.set(
      'Content-Security-Policy',
      allowOwnFrames(typeof own === 'string' ? own : "default-src 'self'"),
    );
    if (!proof.hostEmbedder) res.removeHeader('Cross-Origin-Embedder-Policy');
    res.type('html').send(hostPage(proof));
  });
  app.get(PROOF_PATH + '/frame', (req, res) => {
    const proof = proofCase(req.query.case);
    const nonce = randomBytes(18).toString('base64');
    unlisted(res);
    res.set('Content-Security-Policy', framePolicy(nonce, proof.closed));
    // Google checks the key against the address that asks; the origin alone is enough.
    res.set('Referrer-Policy', 'strict-origin-when-cross-origin');
    if (proof.frameEmbedder === 'none') res.removeHeader('Cross-Origin-Embedder-Policy');
    else res.set('Cross-Origin-Embedder-Policy', proof.frameEmbedder);
    res.type('html').send(framePage(key, nonce));
  });
  app.get(PROOF_PATH + '/host.js', (_req, res) => {
    unlisted(res);
    res.type('application/javascript').send(HOST_SCRIPT);
  });
  app.get(PROOF_PATH + '/host.css', (_req, res) => {
    unlisted(res);
    res.type('text/css').send(HOST_STYLES);
  });
  return true;
}
