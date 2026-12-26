// Closing a form that holds unsaved input asks first. `requestClose` is what the dialog's
// Close button, Escape and Cancel call; render `question` inside the dialog.
import { useConfirm } from './Dialog';

export function useDiscardGuard(dirty: boolean, close: () => void) {
  const { confirm, dialog } = useConfirm();
  async function requestClose() {
    if (dirty) {
      const discard = await confirm({
        title: 'Discard changes?',
        message: 'What you entered here has not been saved and will be lost.',
        confirmLabel: 'Discard changes',
        cancelLabel: 'Keep editing',
        tone: 'danger',
      });
      if (!discard) return;
    }
    close();
  }
  return { requestClose: () => void requestClose(), question: dialog };
}
