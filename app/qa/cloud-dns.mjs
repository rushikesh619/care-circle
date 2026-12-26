// Imported only into an isolated real-QA API process. TLS hostname and AWS signing stay intact.
import dns from 'node:dns';
import { syncBuiltinESMExports } from 'node:module';

if (
  process.env.NODE_ENV !== 'test' ||
  process.env.CARE_CIRCLE_STAGE !== 'synthetic-qa' ||
  process.env.QA_INFRA_MODE !== 'real' ||
  process.env.QA_ALLOW_DESTRUCTIVE !== 'true' ||
  !/^[a-f0-9]{32}$/.test(process.env.CARE_CIRCLE_QA_RUN ?? '')
)
  throw new Error('Cloud DNS routing requires isolated real QA.');

const routes = JSON.parse(process.env.QA_REAL_FAULT_DNS ?? '{}');
for (const [host, address] of Object.entries(routes)) {
  if (
    !/^[a-z0-9.-]+$/.test(host) ||
    !/\.(mongodb\.net|amazonaws\.com)$/.test(host) ||
    !/^127\.77\.[0-9]{1,3}\.[0-9]{1,3}$/.test(address)
  )
    throw new Error('Invalid real QA DNS route.');
}
if (!Object.keys(routes).length) throw new Error('Missing real QA proxy routes.');
const original = dns.lookup;
dns.lookup = function (hostname, options, callback) {
  if (typeof options === 'function') {
    callback = options;
    options = {};
  }
  if (typeof hostname !== 'string' || !hostname)
    return original.call(dns, hostname, options, callback);
  const host = hostname.toLowerCase().replace(/\.$/, '');
  const address = routes[host];
  if (address) {
    queueMicrotask(() => {
      if (options?.all) callback(null, [{ address, family: 4 }]);
      else callback(null, address, 4);
    });
    return;
  }
  // A new Atlas member or alternate AWS hostname must not bypass the fault proxy.
  if (/\.(mongodb\.net|amazonaws\.com)$/.test(host)) {
    const error = Object.assign(new Error('Unmapped real QA cloud destination'), {
      code: 'EHOSTUNREACH',
    });
    queueMicrotask(() => callback(error));
    return;
  }
  return original.call(dns, hostname, options, callback);
};
syncBuiltinESMExports();
