/**
 * Tiga kriteria tetap untuk sistem pendukung keputusan (SPK).
 * Key harus sama persis antara halaman pengaturan bobot, Firestore,
 * dan dialog rekomendasi (SAW).
 */
export const SPK_CRITERIA_KEYS = [
  "jumlah laporan",
  "skor kerusakan",
  "jenis jalan",
] as const;

export type SpkCriteriaKey = (typeof SPK_CRITERIA_KEYS)[number];

export interface SpkCriteriaOption {
  key: SpkCriteriaKey;
  label: string;
  description: string;
}

export const SPK_CRITERIA_OPTIONS: SpkCriteriaOption[] = [
  {
    key: "jumlah laporan",
    label: "Jumlah Laporan",
    description: "Banyaknya laporan masuk di titik lokasi tersebut.",
  },
  {
    key: "skor kerusakan",
    label: "Skor Kerusakan",
    description: "Tingkat keparahan kerusakan berdasarkan deteksi YOLO.",
  },
  {
    key: "jenis jalan",
    label: "Jenis Jalan",
    description: "Klasifikasi hierarki jalan dari metadata peta.",
  },
];

export const getSpkCriteriaLabel = (key: string): string =>
  SPK_CRITERIA_OPTIONS.find((option) => option.key === key)?.label ?? key;
