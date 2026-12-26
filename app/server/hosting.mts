// Server-only network and cookie policy. Defaults to the loopback staging behaviour.
// Hosted mode is opt-in through CARE_CIRCLE_PUBLIC_ORIGIN and never relaxes the
// synthetic-data stage guard enforced by databaseConfig().
export type HostingConfig = {
  hosted: boolean;
  host: string;
  port: number;
  trustProxyHops: number | false;
  secureCookies: boolean;
  allowedOrigins: string[];
};

const loopbackOrigins = ['http://127.0.0.1:5173', 'http://127.0.0.1:8080'];

function port(value: string | undefined): number {
  if (value === undefined || value === '') return 8080;
  if (!/^[1-9][0-9]{0,4}$/.test(value) || Number(value) > 65535)
    throw new Error('PORT must be an integer from 1 to 65535.');
  return Number(value);
}

function publicOrigin(value: string): string {
  const fail = (): never => {
    throw new Error(
      'CARE_CIRCLE_PUBLIC_ORIGIN must be a bare https origin such as https://app.example.com.',
    );
  };
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return fail();
  }
  const host = url.hostname.toLowerCase();
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.pathname !== '/' ||
    url.search ||
    url.hash ||
    value !== url.origin ||
    host === 'localhost' ||
    !host.includes('.') ||
    /^[0-9.]+$/.test(host) ||
    host.includes(':') ||
    host.startsWith('[')
  )
    return fail();
  return url.origin;
}

function proxyHops(value: string | undefined): number {
  if (value === undefined || value === '') return 1;
  if (!/^[1-3]$/.test(value)) throw new Error('TRUST_PROXY_HOPS must be 1, 2 or 3.');
  return Number(value);
}

export function hostingConfig(env: NodeJS.ProcessEnv = process.env): HostingConfig {
  const listenPort = port(env.PORT);
  const configured = env.CARE_CIRCLE_PUBLIC_ORIGIN;
  if (configured === undefined || configured === '')
    return {
      hosted: false,
      host: '127.0.0.1',
      port: listenPort,
      trustProxyHops: false,
      secureCookies: false,
      allowedOrigins: [...loopbackOrigins],
    };
  if (env.NODE_ENV === 'test')
    throw new Error('Hosted mode cannot be combined with NODE_ENV=test.');
  return {
    hosted: true,
    host: '0.0.0.0',
    port: listenPort,
    trustProxyHops: proxyHops(env.TRUST_PROXY_HOPS),
    secureCookies: true,
    allowedOrigins: [publicOrigin(configured)],
  };
}
