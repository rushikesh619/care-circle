// What a failed stage prints before its output tail, so a failure early in a long log stays
// visible in CI: every TAP failure ("not ok" through the closing "...") and every Playwright
// failure (its numbered heading and the error under it, without the attachment list).

const PLAYWRIGHT_FAILURE = /^\s*\d+\) \[[^\]]+\] › /;
const PLAYWRIGHT_END = /^\s*(attachment #\d+:|Error Context:)/;

export function failureBlocks(content) {
  const lines = content.split(/\r?\n/),
    out = [];
  for (let i = 0; i < lines.length; i++) {
    if (/^\s*not ok /.test(lines[i])) {
      for (let j = i; j < lines.length && j < i + 60; j++) {
        out.push(lines[j]);
        if (j > i && /^\s*\.\.\.\s*$/.test(lines[j])) break;
      }
    } else if (PLAYWRIGHT_FAILURE.test(lines[i])) {
      for (let j = i; j < lines.length && j < i + 45; j++) {
        if (j > i && (PLAYWRIGHT_FAILURE.test(lines[j]) || PLAYWRIGHT_END.test(lines[j]))) break;
        out.push(lines[j]);
      }
    }
  }
  const text = out.join('\n');
  return text ? '--- failures ---\n' + text.slice(0, 12000) + '\n--- output tail ---\n' : '';
}
