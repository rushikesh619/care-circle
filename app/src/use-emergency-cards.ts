// The emergency details kept on this device, as the page sees them: which cards exist, whether
// keeping them is switched on, and the few moments they are stored or erased. Storage failures
// never surface as errors: without device storage the app simply keeps no card.
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  CARD_SETTING_KEY,
  cardNeedsSave,
  cardSettingOn,
  type EmergencyCard,
} from './emergency-card-rules.mts';
import { eraseCards, listCards, onCardsChanged, saveCard } from './emergency-card.mts';

function settingOn(): boolean {
  try {
    return cardSettingOn(window.localStorage.getItem(CARD_SETTING_KEY));
  } catch {
    // Storage blocked: nothing can be kept, so the switch reads as off.
    return false;
  }
}

export type EmergencyCards = {
  /** Readable cards on this device, as last read or written by this tab. */
  cards: EmergencyCard[];
  /** The device setting "Keep emergency details on this device". */
  enabled: boolean;
  /** Changes the setting; switching it off erases every card. False if it could not be kept. */
  setEnabled: (on: boolean) => Promise<boolean>;
  /** Reads the cards again (page start with no session). */
  reload: () => Promise<void>;
  /** Stores `card` unless the stored one is as good. */
  store: (card: EmergencyCard) => Promise<void>;
  /** Erases everything except this account's cards (for these circles, once known). */
  keepOnly: (userId: string, groupIds?: readonly string[]) => Promise<void>;
  /** Erases every card on this device. */
  eraseAll: () => Promise<void>;
};

/**
 * `onErasedElsewhere` runs when another tab erased every card (it signed out, was refused, or
 * switched the setting off). The caller checks its own session then, so a tab whose session
 * ended with the other one stops, and a tab whose session still stands stores its copy again.
 */
export function useEmergencyCards(onErasedElsewhere: () => void): EmergencyCards {
  const [cards, setCards] = useState<EmergencyCard[]>([]);
  const [enabled, setEnabledState] = useState(settingOn);
  // What this tab last knew to be stored, readable without waiting for a render.
  const known = useRef<EmergencyCard[]>([]);
  const apply = useCallback((next: EmergencyCard[]) => {
    known.current = next;
    setCards(next);
  }, []);
  const reload = useCallback(async () => {
    try {
      apply(await listCards());
    } catch {
      apply([]);
    }
  }, [apply]);
  // Another tab stored or erased cards, or changed the setting.
  useEffect(
    () =>
      onCardsChanged((kind) => {
        void reload();
        if (kind === 'erased') onErasedElsewhere();
      }),
    [reload, onErasedElsewhere],
  );
  useEffect(() => {
    const changed = (e: StorageEvent) => {
      if (e.key === CARD_SETTING_KEY || e.key === null) setEnabledState(settingOn());
    };
    window.addEventListener('storage', changed);
    return () => window.removeEventListener('storage', changed);
  }, []);
  const store = useCallback(
    async (card: EmergencyCard) => {
      const saved = known.current.find((c) => c.groupId === card.groupId);
      if (!cardNeedsSave(saved, card)) return;
      // Recorded first, so the next snapshot does not start a second write of the same card.
      apply([...known.current.filter((c) => c.groupId !== card.groupId), card]);
      try {
        await saveCard(card);
      } catch {
        apply(known.current.filter((c) => c !== card));
      }
    },
    [apply],
  );
  const keepOnly = useCallback(
    async (userId: string, groupIds?: readonly string[]) => {
      try {
        apply(await eraseCards({ userId, groupIds }));
      } catch {
        apply([]);
      }
    },
    [apply],
  );
  const eraseAll = useCallback(async () => {
    apply([]);
    try {
      await eraseCards();
    } catch {
      // Nothing was readable, so nothing is shown; the next session start erases again.
    }
  }, [apply]);
  const setEnabled = useCallback(
    async (on: boolean) => {
      try {
        window.localStorage.setItem(CARD_SETTING_KEY, on ? 'on' : 'off');
      } catch {
        return false;
      }
      setEnabledState(on);
      if (!on) await eraseAll();
      return true;
    },
    [eraseAll],
  );
  return { cards, enabled, setEnabled, reload, store, keepOnly, eraseAll };
}
