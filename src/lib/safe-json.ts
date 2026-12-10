/**
 * Utilitas pembacaan response JSON yang aman.
 *
 * Endpoint eksternal (server Python YOLOv8 port 5000, Overpass, Nominatim,
 * proxy/CDN, dsb) sering mengembalikan body non-JSON ketika offline atau
 * gagal, misalnya "# 502 Bad Gateway", "503 Service Unavailable", ataupun
 * halaman HTML error. Memanggil `res.json()` langsung pada body seperti itu
 * memunculkan `SyntaxError: Unexpected token '#', ... is not valid JSON`.
 *
 * Helper di selalu membaca `res.text()` lebih dulu, memeriksa `res.ok`,
 * lalu `JSON.parse` dengan fallback yang aman.
 */

export interface SafeJsonResult<T = unknown> {
  /** Status HTTP response (0 bila tidak ada response sama sekali). */
  status: number;
  /** True bila status response sukses (2xx/3xx). */
  ok: boolean;
  /** True bila body berhasil di-parse sebagai JSON. */
  parsed: boolean;
  /** Hasil parse JSON, atau null bila gagal. */
  data: T | null;
  /** Mentah response body (dipotong agar aman untuk log). */
  raw: string;
  /** Deskripsi singkat error bila parse/status gagal. */
  error?: string;
}

const RAW_PREVIEW_LENGTH = 200;

function truncate(raw: string): string {
  if (raw.length <= RAW_PREVIEW_LENGTH) return raw;
  return `${raw.slice(0, RAW_PREVIEW_LENGTH)}...`;
}

/**
 * Membaca body response sebagai JSON tanpa pernah melempar error.
 */
export async function readJsonResponse<T = unknown>(
  response: Response
): Promise<SafeJsonResult<T>> {
  let raw = "";

  try {
    raw = await response.text();
  } catch (error) {
    return {
      status: response.status,
      ok: false,
      parsed: false,
      data: null,
      raw: "",
      error: `Gagal membaca body response: ${
        error instanceof Error ? error.message : "Unknown error"
      }`,
    };
  }

  const trimmed = raw.trim();

  if (trimmed.length === 0) {
    return {
      status: response.status,
      ok: response.ok,
      parsed: false,
      data: null,
      raw: "",
      error: response.ok
        ? "Response body kosong"
        : `Request gagal dengan status ${response.status} (body kosong)`,
    };
  }

  try {
    const data = JSON.parse(trimmed) as T;
    return {
      status: response.status,
      ok: response.ok,
      parsed: true,
      data,
      raw: truncate(raw),
      error: response.ok
        ? undefined
        : `Request gagal dengan status ${response.status}`,
    };
  } catch {
    return {
      status: response.status,
      ok: false,
      parsed: false,
      data: null,
      raw: truncate(raw),
      error: `Response bukan JSON yang valid (status ${response.status}): ${truncate(
        trimmed
      )}`,
    };
  }
}

/**
 * `fetch` + pembacaan JSON aman. Error jaringan (server offline/timeout)
 * ditangkap dan dikembalikan sebagai hasil gagal, bukan exception.
 */
export async function fetchJsonSafely<T = unknown>(
  input: string | URL,
  init?: RequestInit
): Promise<SafeJsonResult<T>> {
  try {
    const response = await fetch(input, init);
    return await readJsonResponse<T>(response);
  } catch (error) {
    return {
      status: 0,
      ok: false,
      parsed: false,
      data: null,
      raw: "",
      error: `Request gagal: ${
        error instanceof Error ? error.message : "Unknown error"
      }`,
    };
  }
}

/**
 * Parse string JSON apa adanya dengan fallback aman (tidak pernah throw).
 */
export function parseJsonSafely<T = unknown>(
  raw: string,
  fallback: T
): T {
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}
