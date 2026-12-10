export interface CompressImageOptions {
  /** Sisi terpanjang maksimum (px). Default 1280. */
  maxDimension?: number;
  /** Kualitas JPEG awal (0-1). Default 0.6. */
  quality?: number;
  /** Target ukuran biner maksimum per gambar. Default 700 KB (di bawah limit 1 MiB Firestore). */
  maxBytes?: number;
}

const DEFAULT_MAX_BYTES = 700 * 1024;

function estimateBase64Bytes(dataUrl: string): number {
  const base64 = dataUrl.split(",")[1] ?? "";
  const padding = base64.endsWith("==") ? 2 : base64.endsWith("=") ? 1 : 0;
  return Math.floor((base64.length * 3) / 4) - padding;
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("Gagal memuat gambar untuk dikompresi."));
    image.src = src;
  });
}

/**
 * Kompres data URL gambar agar aman disimpan sebagai string di Firestore.
 * Mengurangi dimensi + kualitas JPEG, lalu menurunkan kualitas/ukuran
 * secara bertahap sampai di bawah maxBytes.
 */
export async function compressImage(
  dataUrl: string,
  options: CompressImageOptions = {}
): Promise<string> {
  const {
    maxDimension = 1280,
    quality = 0.6,
    maxBytes = DEFAULT_MAX_BYTES,
  } = options;

  if (
    typeof document === "undefined" ||
    typeof Image === "undefined" ||
    !dataUrl.startsWith("data:image")
  ) {
    return dataUrl;
  }

  let image: HTMLImageElement;
  try {
    image = await loadImage(dataUrl);
  } catch {
    return dataUrl;
  }

  let width = image.width;
  let height = image.height;

  if (Math.max(width, height) > maxDimension) {
    const scale = maxDimension / Math.max(width, height);
    width = Math.round(width * scale);
    height = Math.round(height * scale);
  }

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return dataUrl;

  ctx.drawImage(image, 0, 0, width, height);

  let currentQuality = quality;
  let result = canvas.toDataURL("image/jpeg", currentQuality);

  while (estimateBase64Bytes(result) > maxBytes && currentQuality > 0.2) {
    currentQuality = Math.max(0.2, currentQuality - 0.1);
    result = canvas.toDataURL("image/jpeg", currentQuality);
  }

  while (estimateBase64Bytes(result) > maxBytes && Math.max(width, height) > 480) {
    width = Math.round(width * 0.8);
    height = Math.round(height * 0.8);
    canvas.width = width;
    canvas.height = height;
    ctx.drawImage(image, 0, 0, width, height);
    result = canvas.toDataURL("image/jpeg", 0.5);
  }

  if (estimateBase64Bytes(result) > 900 * 1024) {
    throw new Error(
      "Ukuran foto masih terlalu besar setelah dikompresi. Silakan ambil ulang foto."
    );
  }

  return result;
}
