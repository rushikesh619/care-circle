// Builds small, valid PDF files for the browser tests: US Letter pages (612 × 792 points), each
// with filled rectangles the tests can find by colour and one line of text in a standard font.
// Nothing here comes from a real document.

const hex = (seed) =>
  Array.from({ length: 32 }, (_, i) => ((seed * 31 + i * 17) % 256).toString(16).padStart(2, '0'))
    .join('')
    .toUpperCase();

/**
 * @param {{ text: string, marks: { rgb: number[], box: number[] }[] }[]} pages
 * @param {{ locked?: boolean }} [options] locked: the file asks for a password nobody has.
 */
export function pdfFile(pages, { locked = false } = {}) {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [' +
      pages.map((_, i) => 4 + i * 2 + ' 0 R').join(' ') +
      '] /Count ' +
      pages.length +
      ' >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  for (const [i, page] of pages.entries()) {
    const content =
      page.marks.map((m) => m.rgb.join(' ') + ' rg ' + m.box.join(' ') + ' re f').join('\n') +
      '\n0 0 0 rg BT /F1 18 Tf 72 72 Td (' +
      page.text +
      ') Tj ET';
    objects.push(
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] ' +
        '/Resources << /Font << /F1 3 0 R >> >> /Contents ' +
        (5 + i * 2) +
        ' 0 R >>',
      '<< /Length ' + Buffer.byteLength(content) + ' >>\nstream\n' + content + '\nendstream',
    );
  }
  if (locked)
    objects.push(
      '<< /Filter /Standard /V 1 /R 2 /Length 40 /P -44 /O <' + hex(3) + '> /U <' + hex(7) + '> >>',
    );
  let out = '%PDF-1.4\n';
  const offsets = [];
  for (const [i, body] of objects.entries()) {
    offsets.push(Buffer.byteLength(out));
    out += i + 1 + ' 0 obj\n' + body + '\nendobj\n';
  }
  const table = Buffer.byteLength(out);
  out +=
    'xref\n0 ' +
    (objects.length + 1) +
    '\n0000000000 65535 f \n' +
    offsets.map((offset) => String(offset).padStart(10, '0') + ' 00000 n \n').join('') +
    'trailer\n<< /Size ' +
    (objects.length + 1) +
    ' /Root 1 0 R' +
    (locked
      ? ' /Encrypt ' + objects.length + ' 0 R /ID [<' + hex(11) + '> <' + hex(11) + '>]'
      : '') +
    ' >>\nstartxref\n' +
    table +
    '\n%%EOF\n';
  return Buffer.from(out, 'latin1');
}

/** Where a point on the page (in points, from the bottom left) falls on a canvas, as fractions. */
export const onCanvas = (x, y) => [x / 612, (792 - y) / 792];
