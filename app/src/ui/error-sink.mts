// Where an error message goes while a dialog is open. A modal dialog makes the page behind it
// inert and draws over it, so a toast would sit under the backdrop where nobody can dismiss it.
// The dialog on top registers itself here and shows the message inside; with no dialog open the
// caller shows its toast as before.

type Sink = (message: string) => void;
const sinks: Sink[] = [];

/** Registers the dialog now on top; the returned function removes it again. */
export function addErrorSink(sink: Sink): () => void {
  sinks.push(sink);
  return () => {
    const at = sinks.lastIndexOf(sink);
    if (at >= 0) sinks.splice(at, 1);
  };
}

/** Hands `message` to the dialog on top. False when none is open: show it on the page. */
export function routeError(message: string): boolean {
  const sink = sinks.at(-1);
  if (!sink) return false;
  sink(message);
  return true;
}
