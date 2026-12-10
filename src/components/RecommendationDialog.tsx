"use client";

import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useAppContext } from "@/contexts/AppContext";
import { ReportArea, SawResult } from "@/lib/types";
import { getSpkSettings } from "@/lib/firestore/criteria";
import { SPK_CRITERIA_KEYS } from "@/lib/spk/criteria";
import { useEffect, useState } from "react";

// Mapping for criteria values to scores (normalized)
const roadTypeScores: Record<string, number> = {
  motorway: 10,
  trunk: 9,
  primary: 8,
  secondary: 7,
  tertiary: 6,
  unclassified: 5,
  residential: 4,
  service: 3,
  track: 2,
  path: 1,
};

const calculateAverage = (arr: number[]) =>
  arr.length > 0 ? arr.reduce((a, b) => a + b, 0) / arr.length : 0;

const getWeightValue = (
  weights: Record<string, number> | undefined,
  key: string
): number => {
  if (!weights) return 0;
  const target = key.toLowerCase().trim();
  const matchKey = Object.keys(weights).find(
    (weightKey) => weightKey.toLowerCase().trim() === target
  );
  if (!matchKey) return 0;
  const value = weights[matchKey];
  return typeof value === "number" && !isNaN(value) ? value : 0;
};

const getCriteriaCellValue = (area: ReportArea, criteria: string) => {
  switch (criteria.toLowerCase().trim()) {
    case "jumlah laporan":
      return area.reports.length;
    case "skor kerusakan":
      return calculateAverage(
        area.reports.map((r) => r.scoreDamage || 0)
      ).toFixed(2);
    case "jenis jalan":
      return area.geocodingMetadata?.roadType || "-";
    default:
      return "-";
  }
};

export function RecommendationDialog({
  isOpen,
  onOpenChange,
}: {
  isOpen: boolean;
  onOpenChange: (isOpen: boolean) => void;
}) {
  const { reportAreas } = useAppContext();
  const [rankedAreas, setRankedAreas] = useState<SawResult[]>([]);
  const [weights, setWeights] = useState<Record<string, number>>();
  const [criterias, setCriterias] = useState<string[]>([
    ...SPK_CRITERIA_KEYS,
  ]);
  const [isLoaded, setIsLoaded] = useState(false);

  // Baca bobot SPK terpusat dari Firestore setiap kali dialog dibuka agar
  // perubahan dari halaman /dashboard/kriteria-anp langsung terpakai.
  useEffect(() => {
    if (!isOpen) return;

    let active = true;
    setIsLoaded(false);

    const loadSettings = async () => {
      try {
        const settings = await getSpkSettings();
        if (!active) return;
        if (settings) {
          setCriterias(
            settings.criterias.length > 0
              ? settings.criterias
              : [...SPK_CRITERIA_KEYS]
          );
          setWeights(settings.weights);
        } else {
          setCriterias([...SPK_CRITERIA_KEYS]);
          setWeights(undefined);
        }
      } catch (error) {
        console.error("Gagal memuat bobot SPK dari Firestore:", error);
        if (active) {
          setCriterias([...SPK_CRITERIA_KEYS]);
          setWeights(undefined);
        }
      } finally {
        if (active) setIsLoaded(true);
      }
    };

    void loadSettings();

    return () => {
      active = false;
    };
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen || !isLoaded) return;

    const activeAreas = reportAreas.filter((area) => area.status === "Active");

    if (activeAreas.length === 0 || !weights) {
      setRankedAreas([]);
      return;
    }

    // 1. Normalization
    const maxReportCount = Math.max(
      ...activeAreas.map((a) => a.reports.length),
      1
    );

    const normalizedData = activeAreas.map((area) => {
      const avgDamage = calculateAverage(
        area.reports.map((r) => r.scoreDamage || 0)
      );
      const roadType =
        area.geocodingMetadata && area.geocodingMetadata.roadType
          ? roadTypeScores[area.geocodingMetadata.roadType] || 0
          : 0;

      return {
        ...area,
        norm_reportCount: area.reports.length / maxReportCount,
        norm_damageLevel: avgDamage,
        norm_roadType: roadType,
      };
    });

    // 2. Weighted Sum (SAW)
    const scoredData = normalizedData.map((area) => ({
      ...area,
      score:
        area.norm_reportCount * getWeightValue(weights, "jumlah laporan") +
        area.norm_damageLevel * getWeightValue(weights, "skor kerusakan") +
        area.norm_roadType * getWeightValue(weights, "jenis jalan"),
    }));

    // 3. Ranking
    const sortedData = scoredData
      .sort((a, b) => b.score - a.score)
      .map((area, index) => ({
        ...area,
        ranking: index + 1,
      }));

    setRankedAreas(sortedData);
  }, [isOpen, isLoaded, reportAreas, weights]);

  return (
    <Dialog open={isOpen} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-4xl">
        <DialogHeader>
          <DialogTitle>Rekomendasi Prioritas Perbaikan Jalan</DialogTitle>
          <DialogDescription>
            Peringkat area kerusakan jalan berdasarkan tingkat urgensi
            menggunakan metode SAW.
          </DialogDescription>
        </DialogHeader>
        <div className="mt-4 max-h-[60vh] overflow-y-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-[50px]">Peringkat</TableHead>
                <TableHead>Nama Jalan</TableHead>
                {criterias.map((criteria, index) => (
                  <TableHead key={`${criteria}-${index}`}>{criteria}</TableHead>
                ))}
                <TableHead>Skor Area</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rankedAreas.length > 0 ? (
                rankedAreas.map((area) => (
                  <TableRow key={area.id}>
                    <TableCell className="text-center font-bold text-lg">
                      {area.ranking}
                    </TableCell>
                    <TableCell>{area.streetName}</TableCell>
                    {criterias.map((criteria) => (
                      <TableCell key={`${area.id}-${criteria}`}>
                        {getCriteriaCellValue(area, criteria)}
                      </TableCell>
                    ))}
                    <TableCell className="font-medium">
                      {(area.score * 100).toFixed(2)}
                    </TableCell>
                  </TableRow>
                ))
              ) : (
                <TableRow>
                  <TableCell
                    colSpan={criterias.length + 3}
                    className="text-center"
                  >
                    {!weights
                      ? "Bobot kriteria SPK belum diatur. Buka menu Kriteria ANP terlebih dahulu."
                      : "Tidak ada area kerusakan aktif untuk diberi peringkat."}
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </div>
      </DialogContent>
    </Dialog>
  );
}
