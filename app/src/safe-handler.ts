// React and timer handlers must return void. Report unexpected rejections without logging payloads.
export function safeHandler<Event>(
  report: (message: string) => void,
  handler: (event: Event) => unknown,
): (event: Event) => void {
  return (event) => {
    try {
      void Promise.resolve(handler(event)).catch(() =>
        report('Action could not be completed. Review the current record and retry.'),
      );
    } catch {
      report('Action could not be completed. Review the current record and retry.');
    }
  };
}
