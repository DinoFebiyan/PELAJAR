import { doc, getDoc, onSnapshot, setDoc } from "firebase/firestore";
import { getFirebaseDb } from "@/lib/firebase";
import { stripUndefined } from "@/lib/firestore/utils";
import { SPK_CRITERIA_KEYS } from "@/lib/spk/criteria";
import type { SpkSettings } from "@/lib/types";

const SETTINGS_COLLECTION = "settings";
const SPK_SETTINGS_DOC_ID = "spk";

/** Pastikan hasil selalu berisi tepat 3 kriteria tetap. */
export function normalizeSpkSettings(
  data: Partial<SpkSettings> | undefined | null
): SpkSettings {
  const weights: Record<string, number> = {};

  for (const key of SPK_CRITERIA_KEYS) {
    const value = data?.weights?.[key];
    weights[key] = typeof value === "number" && !isNaN(value) ? value : 0;
  }

  return {
    criterias: [...SPK_CRITERIA_KEYS],
    weights,
    updatedAt: data?.updatedAt,
    updatedBy: data?.updatedBy,
  };
}

export async function getSpkSettings(): Promise<SpkSettings | null> {
  const db = getFirebaseDb();
  if (!db) return null;

  const snapshot = await getDoc(
    doc(db, SETTINGS_COLLECTION, SPK_SETTINGS_DOC_ID)
  );
  if (!snapshot.exists()) return null;

  return normalizeSpkSettings(snapshot.data() as Partial<SpkSettings>);
}

export function subscribeSpkSettings(
  onData: (settings: SpkSettings | null) => void,
  onError?: (error: Error) => void
): () => void {
  const db = getFirebaseDb();
  if (!db) {
    onData(null);
    return () => {};
  }

  return onSnapshot(
    doc(db, SETTINGS_COLLECTION, SPK_SETTINGS_DOC_ID),
    (snapshot) => {
      if (!snapshot.exists()) {
        onData(null);
        return;
      }
      onData(normalizeSpkSettings(snapshot.data() as Partial<SpkSettings>));
    },
    (error) => onError?.(error)
  );
}

export async function saveSpkSettings(input: {
  weights: Record<string, number>;
  updatedBy?: string;
}): Promise<void> {
  const db = getFirebaseDb();
  if (!db) {
    throw new Error(
      "Firebase belum dikonfigurasi. Isi environment variable NEXT_PUBLIC_FIREBASE_*."
    );
  }

  const settings = normalizeSpkSettings({
    weights: input.weights,
    updatedAt: Date.now(),
    updatedBy: input.updatedBy,
  });

  await setDoc(
    doc(db, SETTINGS_COLLECTION, SPK_SETTINGS_DOC_ID),
    stripUndefined(settings),
    { merge: true }
  );
}
