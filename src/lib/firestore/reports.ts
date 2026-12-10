import {
  arrayUnion,
  collection,
  doc,
  getDocs,
  increment,
  onSnapshot,
  query,
  updateDoc,
  where,
  writeBatch,
} from "firebase/firestore";
import { getFirebaseDb } from "@/lib/firebase";
import { stripUndefined } from "@/lib/firestore/utils";
import type {
  AreaStatus,
  Feedback,
  GeocodingMetadata,
  Report,
  ReportArea,
} from "@/lib/types";

const AREAS_COLLECTION = "reportAreas";
const REPORTS_COLLECTION = "reports";

type StoredReport = Report & { areaId: string };
type StoredArea = Omit<ReportArea, "reports"> & {
  reportCount?: number;
  streetNameLower?: string;
};

/**
 * Berlangganan (realtime) ke koleksi area dan laporan, lalu menggabungkannya
 * menjadi bentuk `ReportArea[]` yang dipakai UI. Dengan begitu laporan yang
 * dikirim dari perangkat lain langsung muncul tanpa refresh.
 */
export function subscribeReportAreas(
  onData: (areas: ReportArea[]) => void,
  onError?: (error: Error) => void
): () => void {
  const db = getFirebaseDb();
  if (!db) {
    onData([]);
    return () => {};
  }

  let areaDocs: StoredArea[] = [];
  let reportDocs: StoredReport[] = [];
  let areasReady = false;
  let reportsReady = false;

  const emit = () => {
    if (!areasReady || !reportsReady) return;

    const reportsByArea = new Map<string, Report[]>();
    for (const report of reportDocs) {
      const { areaId, ...rest } = report;
      if (!areaId) continue;
      const list = reportsByArea.get(areaId) ?? [];
      list.push(rest as Report);
      reportsByArea.set(areaId, list);
    }

    const areas: ReportArea[] = areaDocs.map((area) => {
      const { reportCount: _reportCount, streetNameLower: _streetNameLower, ...rest } =
        area;
      const reports = (reportsByArea.get(area.id) ?? []).sort(
        (a, b) =>
          new Date(a.reportedAt).getTime() - new Date(b.reportedAt).getTime()
      );
      return { ...(rest as Omit<ReportArea, "reports">), reports };
    });

    onData(areas);
  };

  const unsubAreas = onSnapshot(
    collection(db, AREAS_COLLECTION),
    (snapshot) => {
      areaDocs = snapshot.docs.map((snap) => ({
        ...(snap.data() as StoredArea),
        id: snap.id,
      }));
      areasReady = true;
      emit();
    },
    (error) => onError?.(error)
  );

  const unsubReports = onSnapshot(
    collection(db, REPORTS_COLLECTION),
    (snapshot) => {
      reportDocs = snapshot.docs.map((snap) => ({
        ...(snap.data() as StoredReport),
        id: snap.id,
      }));
      reportsReady = true;
      emit();
    },
    (error) => onError?.(error)
  );

  return () => {
    unsubAreas();
    unsubReports();
  };
}

export interface SaveReportInput {
  streetName: string;
  streetCoords: { lat: number; lng: number };
  geocodingMetadata?: GeocodingMetadata;
  qualityScore: number;
  report: Report;
  roadType?: string;
}

/**
 * Menyimpan satu laporan ke Firestore. Laporan diletakkan pada dokumen
 * terpisah (`reports/{id}`) agar foto base64 tidak menumpuk dan melewati
 * batas 1 MiB per dokumen. Area dibuat/di-update berdasarkan nama jalan.
 */
export async function saveReport(input: SaveReportInput): Promise<void> {
  const db = getFirebaseDb();
  if (!db) {
    throw new Error(
      "Firebase belum dikonfigurasi. Isi environment variable NEXT_PUBLIC_FIREBASE_*."
    );
  }

  const {
    streetName,
    streetCoords,
    geocodingMetadata,
    qualityScore,
    report,
    roadType,
  } = input;
  const streetNameLower = streetName.toLowerCase().trim();

  const areasRef = collection(db, AREAS_COLLECTION);
  const existingSnapshot = await getDocs(
    query(areasRef, where("streetNameLower", "==", streetNameLower))
  );
  const existingAreaDoc = existingSnapshot.docs.find(
    (snap) => (snap.data().status ?? "Active") === "Active"
  );

  const batch = writeBatch(db);
  const areaId = existingAreaDoc?.id ?? doc(areasRef).id;
  const reportRef = doc(collection(db, REPORTS_COLLECTION));

  if (existingAreaDoc) {
    batch.update(doc(db, AREAS_COLLECTION, areaId), {
      reportCount: increment(1),
    });
  } else {
    const areaData = stripUndefined({
      id: areaId,
      streetName,
      streetNameLower,
      streetCoords,
      status: "Active" as AreaStatus,
      address: streetName,
      trafficVolume: "Low",
      roadWidth: 5,
      feedback: [],
      progress: 0,
      geocodingMetadata,
      qualityScore,
      roadType: roadType ?? geocodingMetadata?.roadType,
      reportCount: 1,
    });
    batch.set(doc(db, AREAS_COLLECTION, areaId), areaData);
  }

  const reportData = stripUndefined({
    ...report,
    id: reportRef.id,
    areaId,
  });
  batch.set(reportRef, reportData);

  await batch.commit();
}

export async function updateAreaProgressInFirestore(
  areaId: string,
  progress: number
): Promise<void> {
  const db = getFirebaseDb();
  if (!db) {
    throw new Error("Firebase belum dikonfigurasi.");
  }

  const clamped = Math.max(0, Math.min(100, progress));
  const status: AreaStatus = clamped >= 100 ? "Repaired" : "Active";

  await updateDoc(doc(db, AREAS_COLLECTION, areaId), {
    progress: clamped,
    status,
  });
}

export async function addFeedbackToFirestore(
  areaId: string,
  feedback: Feedback
): Promise<void> {
  const db = getFirebaseDb();
  if (!db) {
    throw new Error("Firebase belum dikonfigurasi.");
  }

  await updateDoc(doc(db, AREAS_COLLECTION, areaId), {
    feedback: arrayUnion(stripUndefined(feedback)),
  });
}
