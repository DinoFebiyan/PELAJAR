"use client";

import React, { useState, useEffect, useCallback } from 'react';
import { User, Report, ReportArea, AreaStatus, Feedback, UserRole, GeocodingMetadata } from '@/lib/types';
import { useRouter } from 'next/navigation';
import { getStreetNameFromOverpass } from '@/lib/utils';
import { migrateLocalDataToFirestore } from '@/lib/data-migration';
import { isFirebaseConfigured } from '@/lib/firebase';
import {
  subscribeReportAreas,
  saveReport,
  updateAreaProgressInFirestore,
  addFeedbackToFirestore,
} from '@/lib/firestore/reports';
import {
  authenticateUser,
  createUser,
  getSessionUser,
  ensureDefaultUsers,
  updateUserInFirestore,
  SESSION_STORAGE_KEY,
} from '@/lib/firestore/users';

// Helper function to calculate area quality score
const calculateAreaQualityScore = (
  geocodingMetadata: GeocodingMetadata | undefined,
  reportCount: number
): number => {
  let score = 0.5; // Base score

  if (geocodingMetadata) {
    // Geocoding confidence contributes 40% to quality score
    score += geocodingMetadata.confidence * 0.4;

    // Source reliability contributes 20% to quality score
    const sourceReliability = {
      'overpass': 1.0,
      'nominatim': 0.8,
      'fallback': 0.2,
      'error_fallback': 0.1,
      'batch_error_fallback': 0.1
    };
    score += (sourceReliability[geocodingMetadata.source] || 0.1) * 0.2;

    // Road type contributes 20% to quality score
    if (geocodingMetadata.roadType) {
      const roadTypeScore = {
        'motorway': 1.0,
        'trunk': 0.9,
        'primary': 0.8,
        'secondary': 0.7,
        'tertiary': 0.6,
        'unclassified': 0.5,
        'residential': 0.4,
        'service': 0.3
      };
      score += (roadTypeScore[geocodingMetadata.roadType as keyof typeof roadTypeScore] || 0.2) * 0.2;
    }
  }

  // Report density contributes 20% to quality score
  const reportDensityScore = Math.min(reportCount / 5, 1.0); // Max score at 5+ reports
  score += reportDensityScore * 0.2;

  return Math.min(Math.max(score, 0), 1); // Clamp between 0 and 1
};

interface AppContextType {
  user: User | null;
  loading: boolean;
  reportAreas: ReportArea[];
  login: (username: string, pass: string) => Promise<boolean>;
  logout: () => void;
  register: (username: string, email: string, pass: string, role?: UserRole) => Promise<{ success: boolean; message: string }>;
  addReport: (newReportData: Omit<Report, 'id' | 'reportedAt' | 'address' | 'damageLevel' | 'reporterRole' | 'geocodingMetadata'>) => Promise<boolean>;
  updateAreaProgress: (areaId: string, progress: number) => Promise<void>;
  addFeedback: (areaId: string, feedback: Feedback) => Promise<void>;
  getAreaById: (id: string) => ReportArea | undefined;
  isAreaDetailOpen: boolean;
  setAreaDetailOpen: (isOpen: boolean) => void;
  updateAccount: (username: string, email: string, password?: string) => Promise<{ success: boolean; message: string }>;
}

const AppContext = React.createContext<AppContextType | undefined>(undefined);

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [reportAreas, setReportAreas] = useState<ReportArea[]>([]);
  const [loading, setLoading] = useState(true);
  const [isAreaDetailOpen, setAreaDetailOpen] = useState(false);
  const router = useRouter();

  useEffect(() => {
    let active = true;
    let unsubscribeAreas: (() => void) | undefined;

    const bootstrap = async () => {
      try {
        if (isFirebaseConfigured()) {
          // Pindahkan data lama (jika ada) lalu pastikan akun default tersedia.
          try {
            await migrateLocalDataToFirestore();
          } catch (error) {
            console.warn('Migrasi data lama gagal:', error);
          }

          try {
            await ensureDefaultUsers();
          } catch (error) {
            console.warn('Gagal menyiapkan akun default:', error);
          }

          // Pulihkan sesi login (userId disimpan lokal, profil divalidasi ke Firestore).
          const storedUserId = localStorage.getItem(SESSION_STORAGE_KEY);
          if (storedUserId) {
            try {
              const sessionUser = await getSessionUser(storedUserId);
              if (active && sessionUser) {
                setUser(sessionUser);
              } else if (active) {
                localStorage.removeItem(SESSION_STORAGE_KEY);
              }
            } catch (error) {
              console.warn('Gagal memulihkan sesi:', error);
            }
          }
        }
      } catch (error) {
        console.error('Failed to initialize app data:', error);
      } finally {
        if (active) {
          setLoading(false);
        }
      }

      if (!active) return;

      // Realtime listener: laporan dari perangkat lain langsung muncul.
      unsubscribeAreas = subscribeReportAreas(
        (areas) => {
          if (active) setReportAreas(areas);
        },
        (error) => {
          console.error('Gagal berlangganan data laporan Firestore:', error);
        }
      );
    };

    void bootstrap();

    return () => {
      active = false;
      unsubscribeAreas?.();
    };
  }, []);

  const login = async (username: string, pass: string): Promise<boolean> => {
    try {
      const authUser = await authenticateUser(username, pass);
      if (!authUser) return false;

      localStorage.setItem(SESSION_STORAGE_KEY, authUser.id);
      setUser(authUser);
      return true;
    } catch (error) {
      console.error('Login gagal:', error);
      return false;
    }
  };

  const register = async (
    username: string,
    email: string,
    pass: string,
    role: UserRole = 'user'
  ): Promise<{ success: boolean; message: string }> => {
    try {
      return await createUser(username, email, pass, role);
    } catch (error) {
      console.error('Registrasi gagal:', error);
      return {
        success: false,
        message:
          'Registrasi gagal. Periksa koneksi dan konfigurasi Firebase Anda.',
      };
    }
  };

  const logout = () => {
    localStorage.removeItem(SESSION_STORAGE_KEY);
    setUser(null);
    router.push('/login');
  };

  const addReport = async (newReportData: Omit<Report, 'id' | 'reportedAt' | 'address' | 'damageLevel' | 'reporterRole' | 'geocodingMetadata'>): Promise<boolean> => {
    if (!user) return false;

    // Validate input coordinates
    if (!newReportData.coords ||
        typeof newReportData.coords.lat !== 'number' ||
        typeof newReportData.coords.lng !== 'number' ||
        isNaN(newReportData.coords.lat) ||
        isNaN(newReportData.coords.lng)) {
      console.error('Invalid coordinates provided:', newReportData.coords);
      return false;
    }

    let streetName: string;
    let streetCoords: { lat: number, lng: number };
    let geocodingMetadata: GeocodingMetadata | undefined;

    try {
      const result = await getStreetNameFromOverpass(newReportData.coords.lat, newReportData.coords.lng);

      streetName = result.streetName || 'Unknown Street';
      streetCoords = result.streetCoords &&
                    typeof result.streetCoords.lat === 'number' &&
                    typeof result.streetCoords.lng === 'number'
                    ? result.streetCoords
                    : newReportData.coords; // Fallback to original coords
      geocodingMetadata = result.metadata;

    } catch (error) {
      console.error("Error during geocoding process:", error);

      streetName = `Area Dekat ${newReportData.coords.lat.toFixed(3)}, ${newReportData.coords.lng.toFixed(3)}`;
      streetCoords = newReportData.coords;
      geocodingMetadata = {
        confidence: 0.1,
        source: 'error_fallback',
        timestamp: Date.now(),
        error: error instanceof Error ? error.message : 'Unknown geocoding error'
      };
    }

    const newReport: Report = {
      ...newReportData,
      id: new Date().getTime().toString(),
      reportedAt: new Date().toISOString(),
      address: streetName,
      damageLevel: 'Medium',
      reporterRole: user.role,
      geocodingMetadata,
    };

    try {
      await saveReport({
        streetName,
        streetCoords,
        geocodingMetadata,
        qualityScore: calculateAreaQualityScore(geocodingMetadata, 1),
        report: newReport,
        roadType: newReport.roadType,
      });
      return true;
    } catch (error) {
      console.error('Gagal menyimpan laporan ke Firestore:', error);
      return false;
    }
  };

  const updateAreaProgress = async (areaId: string, progress: number): Promise<void> => {
    await updateAreaProgressInFirestore(areaId, progress);
  };

  const addFeedback = async (areaId: string, feedback: Feedback): Promise<void> => {
    await addFeedbackToFirestore(areaId, feedback);
  };

  const getAreaById = useCallback((id: string) => {
    return reportAreas.find(area => area.id === id);
  }, [reportAreas]);

  const updateAccount = async (username: string, email: string, password?: string): Promise<{ success: boolean; message: string }> => {
    if (!user || !(user as any).id) {
      return { success: false, message: 'Pengguna tidak ditemukan.' };
    }
    const userId = (user as any).id;
    const result = await updateUserInFirestore(userId, username, email, password);
    if (result.success) {
      const updated = await getSessionUser(userId);
      if (updated) {
        setUser(updated);
      }
    }
    return result;
  };

  const value = {
    user,
    loading,
    reportAreas,
    login,
    logout,
    register,
    addReport,
    updateAreaProgress,
    addFeedback,
    getAreaById,
    isAreaDetailOpen,
    setAreaDetailOpen,
    updateAccount,
  };

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export const useAppContext = () => {
  const context = React.useContext(AppContext);
  if (context === undefined) {
    throw new Error('useAppContext must be used within an AppProvider');
  }
  return context;
};
