/**
 * Migrasi data lama dari localStorage ke Cloud Firestore (sekali jalan).
 *
 * Setelah migrasi berhasil, key localStorage lama dibersihkan agar data
 * tidak lagi disimpan per-browser. Bila Firebase belum dikonfigurasi,
 * fungsi ini tidak melakukan apa-apa.
 */

import {
  collection,
  doc,
  getDocs,
  limit,
  query,
  writeBatch,
} from "firebase/firestore";
import { getFirebaseDb, isFirebaseConfigured } from "@/lib/firebase";
import { stripUndefined } from "@/lib/firestore/utils";
import { saveSpkSettings, getSpkSettings } from "@/lib/firestore/criteria";
import { migrateLegacyUsers } from "@/lib/firestore/users";
import type { ReportArea } from "@/lib/types";

const LEGACY_KEYS = [
  "reportAreas",
  "users",
  "ahpResults",
  "ahpCriterias",
  "user",
];

function safeParse<T>(key: string): T | null {
  if (typeof localStorage === "undefined") return null;
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    return JSON.parse(raw) as T;
  } catch (error) {
    console.warn(`Gagal membaca data lama "${key}":`, error);
    return null;
  }
}

async function migrateAreas(): Promise<boolean> {
  const db = getFirebaseDb();
  if (!db) return false;

  const existing = await getDocs(
    query(collection(db, "reportAreas"), limit(1))
  );
  if (!existing.empty) return true; // Firestore sudah berisi data, lewati.

  const legacyAreas = safeParse<ReportArea[]>("reportAreas");
  if (!Array.isArray(legacyAreas) || legacyAreas.length === 0) return true;

  for (const area of legacyAreas) {
    if (!area || !area.streetName) continue;

    const areaRef = doc(collection(db, "reportAreas"));
    const reports = Array.isArray(area.reports) ? area.reports : [];
    const { reports: _reports, ...areaRest } = area;

    const batch = writeBatch(db);
    batch.set(
      areaRef,
      stripUndefined({
        ...areaRest,
        id: areaRef.id,
        streetNameLower: area.streetName.toLowerCase().trim(),
        reportCount: reports.length,
      })
    );

    for (const report of reports) {
      if (!report || !report.id) continue;
      const reportRef = doc(collection(db, "reports"));
      batch.set(
        reportRef,
        stripUndefined({
          ...report,
          id: reportRef.id,
          areaId: areaRef.id,
        })
      );
    }

    await batch.commit();
  }

  return true;
}

async function migrateSpkSettings(): Promise<boolean> {
  const legacyWeights = safeParse<Record<string, number>>("ahpResults");
  if (!legacyWeights || typeof legacyWeights !== "object") return true;

  // Jangan menimpa bobot yang sudah tersimpan di Firestore.
  const existing = await getSpkSettings();
  if (existing) return true;

  await saveSpkSettings({ weights: legacyWeights, updatedBy: "migration" });
  return true;
}

async function migrateUsers(): Promise<boolean> {
  const legacyUsers = safeParse<
    Array<{
      username: string;
      email: string;
      password?: string;
      role?: "admin" | "user" | "surveyor";
    }>
  >("users");

  if (!Array.isArray(legacyUsers) || legacyUsers.length === 0) return true;

  await migrateLegacyUsers(legacyUsers);
  return true;
}

export async function migrateLocalDataToFirestore(): Promise<void> {
  if (typeof window === "undefined") return;
  if (!isFirebaseConfigured()) return;

  let allSucceeded = true;

  try {
    const areasOk = await migrateAreas();
    allSucceeded = allSucceeded && areasOk;
  } catch (error) {
    allSucceeded = false;
    console.error("Migrasi area/laporan ke Firestore gagal:", error);
  }

  try {
    const spkOk = await migrateSpkSettings();
    allSucceeded = allSucceeded && spkOk;
  } catch (error) {
    allSucceeded = false;
    console.error("Migrasi bobot SPK ke Firestore gagal:", error);
  }

  try {
    const usersOk = await migrateUsers();
    allSucceeded = allSucceeded && usersOk;
  } catch (error) {
    allSucceeded = false;
    console.error("Migrasi pengguna ke Firestore gagal:", error);
  }

  if (allSucceeded) {
    for (const key of LEGACY_KEYS) {
      localStorage.removeItem(key);
    }
    console.log("Migrasi localStorage ke Firestore selesai.");
  }
}
