// These values were individually reviewed in run 49121155374.
// A new timestamp, URL, risk level or alert ID must be reviewed again.
const publicConstants = new Set(['1633899596', '1717785676', '1717846356']);
const assetPattern = /^\/assets\/([A-Za-z0-9_-]+\.js)$/;

function accepted(alert, instance, origin, readAsset) {
  const url = new URL(instance.uri);
  if (url.origin !== origin || instance.method !== 'GET') return false;
  if (alert.pluginid === '10049' && alert.riskcode === '0')
    return instance.evidence === 'no-store';
  if (alert.pluginid === '10109' && alert.riskcode === '0')
    return (
      url.pathname === '/' &&
      /^<script type="module" crossorigin src="\/assets\/[A-Za-z0-9_-]+\.js"><\/script>$/.test(
        instance.evidence,
      )
    );
  if (alert.pluginid === '10096' && alert.riskcode === '1' && alert.confidence === '1') {
    const asset = assetPattern.exec(url.pathname);
    return (
      Boolean(asset) &&
      !url.search &&
      publicConstants.has(instance.evidence) &&
      readAsset(asset[1]).includes(instance.evidence)
    );
  }
  return false;
}

export function reviewZap(status, report, url, readAsset) {
  const fail = (message) => ({ ok: false, message });
  if (status !== 0 && status !== 2) return fail('ZAP execution failed: ' + status);
  const origin = new URL(url).origin;
  if (
    report?.['@programName'] !== 'ZAP' ||
    !Array.isArray(report.site) ||
    report.site.length !== 1 ||
    report.site[0]['@name'] !== origin ||
    !Array.isArray(report.site[0].alerts)
  )
    return fail('Unexpected or incomplete ZAP report.');
  const blocked = [];
  const reviewed = [];
  for (const alert of report.site[0].alerts) {
    if (
      !Array.isArray(alert.instances) ||
      !alert.instances.length ||
      Number(alert.count) !== alert.instances.length
    )
      return fail('Incomplete alert instance evidence.');
    const ok = alert.instances.every((instance) => accepted(alert, instance, origin, readAsset));
    (ok ? reviewed : blocked).push(alert.pluginid + ':' + alert.name);
  }
  if (status === 2 && !reviewed.length && !blocked.length)
    return fail('ZAP returned warnings without alert evidence.');
  if (blocked.length) return fail('Unreviewed findings: ' + blocked.join('; '));
  return { ok: true, message: 'No blocking findings. Reviewed: ' + reviewed.join('; ') };
}
