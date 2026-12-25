// Saves a document's file to the device, under a name made from its title.
import type { ApiRequest } from './api-response';
import type { Document } from './api-types';
import { downloadName } from './document-rules.mts';

export async function downloadDocument(request: ApiRequest, d: Document) {
  const blob = await request('/documents/' + d.id + '/content', {
    signal: AbortSignal.timeout(120000),
  });
  if (!(blob instanceof Blob)) throw Error('Invalid document response');
  const url = URL.createObjectURL(blob);
  try {
    const a = document.createElement('a');
    a.href = url;
    a.download = downloadName(d.title, d.mimeType);
    a.click();
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}
