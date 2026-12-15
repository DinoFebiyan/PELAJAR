"use client";

import { useState, useRef, useEffect, useCallback } from "react";
import { useRouter } from "next/navigation";
import { useAppContext } from "@/contexts/AppContext";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { useToast } from "@/hooks/use-toast";
import { Camera, Send, X, Check, Loader2, LocateFixed } from "lucide-react";
import Image from "next/image";
import { Textarea } from "@/components/ui/textarea";
import { Alert, AlertTitle, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { getStreetNameFromOverpass } from "@/lib/utils";
import urlToFile from "@/lib/url-to-file";
import calculatePolygonArea from "@/utils/calculatePolygonArea";
import { DetectionResult } from "@/lib/types/DetectionResult";
import calculateTOPSIS from "@/utils/topsis-yolo";
import { fetchJsonSafely, readJsonResponse } from "@/lib/safe-json";
import { compressImage } from "@/lib/image";

export function ReportForm() {
  const { addReport, user } = useAppContext();
  const router = useRouter();
  const { toast } = useToast();

  const [isCameraOn, setIsCameraOn] = useState(false);
  const [hasCameraPermission, setHasCameraPermission] = useState<
    boolean | null
  >(null);
  const [capturedImage, setCapturedImage] = useState<string | null>(null);
  const [description, setDescription] = useState("");
  const [coords, setCoords] = useState<{ lat: number; lng: number } | null>(
    null
  );
  const [isLoading, setIsLoading] = useState(false);
  const [isLocating, setIsLocating] = useState(false);
  const [locationInfo, setLocationInfo] = useState<{
    streetName?: string;
    confidence?: number;
    source?: string;
  } | null>(null);
  const [isGeocodingLocation, setIsGeocodingLocation] = useState(false);

  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const stopCamera = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
      setIsCameraOn(false);
    }
  }, []);

  const startCamera = async () => {
    if (navigator.mediaDevices && navigator.mediaDevices.getUserMedia) {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: "environment" },
        });
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
        }
        streamRef.current = stream;
        setIsCameraOn(true);
        setHasCameraPermission(true);
        setCapturedImage(null);
      } catch (err) {
        console.error("Error accessing camera:", err);
        setHasCameraPermission(false);
        toast({
          variant: "destructive",
          title: "Camera Error",
          description: "Could not access the camera. Please check permissions.",
        });
      }
    } else {
      setHasCameraPermission(false);
      toast({
        variant: "destructive",
        title: "Camera Error",
        description: "Camera is not supported by your browser.",
      });
    }
  };

  const captureImage = () => {
    if (videoRef.current) {
      const canvas = document.createElement("canvas");
      canvas.width = videoRef.current.videoWidth;
      canvas.height = videoRef.current.videoHeight;
      canvas.getContext("2d")?.drawImage(videoRef.current, 0, 0);
      const dataUrl = canvas.toDataURL("image/jpeg");
      setCapturedImage(dataUrl);
      stopCamera();
    }
  };

  const getLocation = useCallback(() => {
    setIsLocating(true);
    setLocationInfo(null);

    if (navigator.geolocation) {
      navigator.geolocation.getCurrentPosition(
        async (position) => {
          const newCoords = {
            lat: position.coords.latitude,
            lng: position.coords.longitude,
          };
          setCoords(newCoords);
          setIsLocating(false);

          // Start geocoding to get street name preview
          setIsGeocodingLocation(true);
          try {
            const result = await getStreetNameFromOverpass(
              newCoords.lat,
              newCoords.lng
            );
            setLocationInfo({
              streetName: result.streetName,
              confidence: result.metadata?.confidence,
              source: result.metadata?.source,
            });
            toast({
              title: "Lokasi Ditemukan",
              description: `Lokasi disetel: ${result.streetName}`,
            });
          } catch (error) {
            console.warn("Failed to get street name preview:", error);
            toast({
              title: "Lokasi Ditemukan",
              description: "Lokasi saat ini telah disetel.",
            });
          } finally {
            setIsGeocodingLocation(false);
          }
        },
        () => {
          toast({
            variant: "destructive",
            title: "Geolocation Error",
            description: "Tidak dapat mengambil lokasi Anda.",
          });
          setIsLocating(false);
        }
      );
    } else {
      toast({
        variant: "destructive",
        title: "Geolocation Error",
        description: "Lokasi tidak didukung oleh browser Anda.",
      });
      setIsLocating(false);
    }
  }, [toast]);

  useEffect(() => {
    getLocation();

    return () => {
      stopCamera();
    };
  }, [getLocation, stopCamera]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!capturedImage || !coords) {
      toast({
        variant: "destructive",
        title: "Informasi Tidak Lengkap",
        description: "Silakan ambil gambar dan pastikan lokasi sudah disetel.",
      });
      return;
    }
    setIsLoading(true);

    try {
      const roadInfo = await fetchRoadInfo(coords.lat, coords.lng);

      // membuat nama file yang unik untuk menyimpan label dari yolo
      const uniqueFileName = `captured-photo-${new Date().getTime()}.jpeg`;
      // mengubah url menjadi file
      const photo: File = urlToFile(capturedImage, uniqueFileName);
      // membuat form data berisi file gambar untuk di kirim ke deteksi yolo
      const formData = new FormData();
      formData.append("file", photo);
      const response = await fetch("/api/yolo/detect", {
        method: "POST",
        body: formData,
      });
      // mendapatkan hasil json dari api deteksi yolo secara aman
      const yoloResult = await readJsonResponse<any>(response);
      const resultYolo = yoloResult.data || {
        success: true,
        fallback: true,
        labelPath: "",
        predictions: [],
      };

      let rawDetections: DetectionResult[] = [];

      if (resultYolo.labelPath) {
        try {
          const fetchLabel = await fetch(resultYolo.labelPath);
          const labelResult = await readJsonResponse<any>(fetchLabel);
          if (labelResult.ok && Array.isArray(labelResult.data?.detections)) {
            rawDetections = labelResult.data.detections;
          }
        } catch (labelErr) {
          console.warn("Gagal membaca file label YOLO:", labelErr);
        }
      }

      const processedResults = rawDetections.map(
        (detection: DetectionResult) => {
          let className;
          switch (detection.class_name) {
            case "D00":
              className = 1;
              break;
            case "D10":
              className = 2;
              break;
            case "D20":
              className = 3;
              break;
            case "D40":
              className = 4;
              break;
            default:
              className = 0;
              break;
          }
          const confidence = detection.confidence;
          const polygonCoords = detection.polygon;

          const area =
            (calculatePolygonArea(polygonCoords) / (640 * 640)) * 100;

          return {
            class_name: className,
            confidence: confidence,
            polygon: area,
          };
        }
      );
      // proses topsis untuk menghitung skor per kriteria
      const topsis = calculateTOPSIS(processedResults);
      // mendapat skor akhir dari output yolo
      let finalScore: number = 0;
      for (let i = 0; i < topsis!.length; i++) {
        finalScore += topsis![i];
      }

      // Kompres foto agar aman disimpan sebagai string base64 di Firestore.
      const storedImage = await compressImage(capturedImage);

      const saved = await addReport({
        image: storedImage,
        labelPath: resultYolo.labelPath,
        scoreDamage: finalScore,
        roadType: roadInfo?.roadType,
        description,
        coords,
        ...roadInfo, // roadName, roadType, roadLength
      });
      if (!saved) {
        throw new Error(
          "Laporan gagal disimpan. Pastikan Firebase sudah dikonfigurasi dan Anda masih login."
        );
      }
      toast({
        title: "Laporan Dikirim",
        description: "Terima kasih atas kontribusi Anda.",
      });
      router.push("/dashboard");
    } catch (error) {
      console.error(error);
      toast({
        variant: "destructive",
        title: "Pengiriman Gagal",
        description: "Tidak dapat mengirim laporan Anda. " + error,
      });
      setIsLoading(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-6">
      <div>
        <Label>Foto Kerusakan (Laporan oleh: {user?.role})</Label>
        <div className="mt-2 w-full aspect-video rounded-lg border-2 border-dashed border-border flex items-center justify-center bg-muted/50 overflow-hidden relative">
          <video
            ref={videoRef}
            autoPlay
            muted
            playsInline
            className={`w-full h-full object-cover ${
              isCameraOn ? "block" : "hidden"
            }`}
          />
          {capturedImage && (
            <Image
              src={capturedImage}
              alt="Captured damage"
              layout="fill"
              objectFit="cover"
            />
          )}
          {!isCameraOn && !capturedImage && (
            <div className="text-center text-muted-foreground p-4">
              <Camera className="mx-auto h-12 w-12" />
              <p className="mt-2">Mulai kamera untuk mengambil foto</p>
            </div>
          )}
        </div>

        {hasCameraPermission === false && (
          <Alert variant="destructive" className="mt-2">
            <AlertTitle>Akses Kamera Ditolak</AlertTitle>
            <AlertDescription>
              Silakan izinkan akses kamera di pengaturan browser Anda untuk menggunakan fitur ini.
            </AlertDescription>
          </Alert>
        )}

        <div className="mt-2 flex gap-2">
          {!isCameraOn ? (
            <Button type="button" onClick={startCamera}>
              <Camera className="mr-2 h-4 w-4" />
              {capturedImage ? "Retake Photo" : "Mulai Kamera"}
            </Button>
          ) : (
            <>
              <Button type="button" onClick={captureImage} variant="default">
                <Check className="mr-2 h-4 w-4" />
                Ambil Foto
              </Button>
              <Button type="button" onClick={stopCamera} variant="outline">
                <X className="mr-2 h-4 w-4" />
                Tutup Kamera
              </Button>
            </>
          )}
        </div>
      </div>

      <div className="space-y-2">
        <Label htmlFor="description">Deskripsi (Opsional)</Label>
        <Textarea
          id="description"
          placeholder="Tambahkan deskripsi singkat tentang kerusakan jalan..."
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          disabled={isLoading}
        />
      </div>

      <div className="space-y-2">
        <Label className="flex items-center gap-2">
          Lokasi
          {isLocating && <Loader2 className="h-4 w-4 animate-spin" />}
          {isGeocodingLocation && (
            <Badge variant="secondary" className="text-xs">
              Mendapatkan nama jalan...
            </Badge>
          )}
        </Label>

        <div className="space-y-2">
          <div className="flex items-center gap-2 text-sm text-muted-foreground p-2 border rounded-md">
            <LocateFixed className="h-4 w-4 text-primary" />
            <span>
              {coords
                ? `Lat: ${coords.lat.toFixed(4)}, Lng: ${coords.lng.toFixed(4)}`
                : "Location not set"}
            </span>
          </div>

          {locationInfo && (
            <div className="p-2 bg-muted rounded-md">
              <div className="flex items-center justify-between">
                <div className="text-sm">
                  <div className="font-medium">{locationInfo.streetName}</div>
                  {locationInfo.confidence && (
                    <div className="text-xs text-muted-foreground">
                      Kepercayaan: {(locationInfo.confidence * 100).toFixed(0)}%
                      {locationInfo.source &&
                        ` • Source: ${locationInfo.source}`}
                    </div>
                  )}
                </div>
                <Badge
                  variant={
                    !locationInfo.confidence
                      ? "secondary"
                      : locationInfo.confidence >= 0.7
                      ? "default"
                      : locationInfo.confidence >= 0.3
                      ? "secondary"
                      : "destructive"
                  }
                  className="text-xs"
                >
                  {!locationInfo.confidence
                    ? "Preview"
                    : locationInfo.confidence >= 0.7
                    ? "High Quality"
                    : locationInfo.confidence >= 0.3
                    ? "Medium Quality"
                    : "Low Quality"}
                </Badge>
              </div>
            </div>
          )}
        </div>

        <Button
          type="button"
          variant="link"
          size="sm"
          className="p-0 h-auto"
          onClick={getLocation}
          disabled={isLocating || isGeocodingLocation}
        >
          {isLocating
            ? "Mendapatkan lokasi..."
            : isGeocodingLocation
            ? "Memproses..."
            : "Perbarui lokasi"}
        </Button>
      </div>

      <Button
        type="submit"
        className="w-full"
        disabled={isLoading || !capturedImage || !coords}
      >
        {isLoading ? (
          <Loader2 className="mr-2 h-4 w-4 animate-spin" />
        ) : (
          <Send className="mr-2 h-4 w-4" />
        )}
        {isLoading ? "Mengirim..." : "Kirim Laporan"}
      </Button>
    </form>
  );
}

async function fetchRoadInfo(lat: number, lon: number) {
  const query = `
    [out:json];
    way(around:500,${lat},${lon})[highway];
    (._;>;);
    out geom;
  `;
  const result = await fetchJsonSafely<any>(
    "https://overpass-api.de/api/interpreter",
    {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        "User-Agent":
          "PELAJAR-DesainPelaporanJalan/1.0 (your-email@example.com)",
      },
      body: "data=" + encodeURIComponent(query),
    }
  );

  if (!result.ok || !result.data?.elements) return null;

  const data = result.data;
  const way = data.elements.find(
    (el: any) => el.type === "way" && el.tags && el.tags.name
  );
  if (!way) return null;

  // Hitung panjang jalan (pakai Haversine)
  let length = 0;
  for (let i = 1; i < way.geometry.length; i++) {
    length += haversine(way.geometry[i - 1], way.geometry[i]);
  }

  return {
    roadName: way.tags.name,
    roadType: way.tags.highway,
    roadLength: length, // dalam meter
  };
}

// Fungsi Haversine sederhana
function haversine(
  a: { lat: number; lon: number },
  b: { lat: number; lon: number }
) {
  const toRad = (x: number) => (x * Math.PI) / 180;
  const R = 6371000; // meter
  const dLat = toRad(b.lat - a.lat);
  const dLon = toRad(b.lon - a.lon);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);

  const aVal =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.sin(dLon / 2) * Math.sin(dLon / 2) * Math.cos(lat1) * Math.cos(lat2);
  const c = 2 * Math.atan2(Math.sqrt(aVal), Math.sqrt(1 - aVal));
  return R * c;
}
