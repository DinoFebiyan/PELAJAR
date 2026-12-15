import {
  addDoc,
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  updateDoc,
  where,
} from "firebase/firestore";
import { getFirebaseDb } from "@/lib/firebase";
import { stripUndefined } from "@/lib/firestore/utils";
import type { User, UserRole } from "@/lib/types";

const USERS_COLLECTION = "users";
export const SESSION_STORAGE_KEY = "pelajar_session_uid";

export interface AuthUser extends User {
  id: string;
}

interface StoredUser {
  username: string;
  email: string;
  passwordHash: string;
  salt: string;
  role: UserRole;
}

function toAuthUser(id: string, record: StoredUser): AuthUser {
  return {
    id,
    username: record.username,
    email: record.email,
    role: record.role,
  };
}

async function hashPassword(password: string, salt: string): Promise<string> {
  const value = `${salt}:${password}`;

  if (typeof crypto === "undefined" || !crypto.subtle) {
    // Fallback untuk konteks non-secure; bukan hash kriptografis.
    return btoa(value);
  }

  const data = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

function generateSalt(): string {
  if (typeof crypto !== "undefined" && crypto.getRandomValues) {
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    return Array.from(bytes)
      .map((byte) => byte.toString(16).padStart(2, "0"))
      .join("");
  }
  return `${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;
}

export async function createUser(
  username: string,
  email: string,
  password: string,
  role: UserRole = "user"
): Promise<{ success: boolean; message: string }> {
  const db = getFirebaseDb();
  if (!db) {
    return {
      success: false,
      message:
        "Firebase belum dikonfigurasi. Isi environment variable NEXT_PUBLIC_FIREBASE_*.",
    };
  }

  const [byUsername, byEmail] = await Promise.all([
    getDocs(
      query(
        collection(db, USERS_COLLECTION),
        where("username", "==", username),
        limit(1)
      )
    ),
    getDocs(
      query(
        collection(db, USERS_COLLECTION),
        where("email", "==", email),
        limit(1)
      )
    ),
  ]);

  if (!byUsername.empty) {
    return { success: false, message: "Username is already taken." };
  }
  if (!byEmail.empty) {
    return {
      success: false,
      message: "An account with this email already exists.",
    };
  }

  const salt = generateSalt();
  const passwordHash = await hashPassword(password, salt);

  await addDoc(
    collection(db, USERS_COLLECTION),
    stripUndefined({ username, email, passwordHash, salt, role })
  );

  return { success: true, message: "Registration successful." };
}

export async function authenticateUser(
  username: string,
  password: string
): Promise<AuthUser | null> {
  const db = getFirebaseDb();
  if (!db) return null;

  const snapshot = await getDocs(
    query(
      collection(db, USERS_COLLECTION),
      where("username", "==", username),
      limit(1)
    )
  );

  if (snapshot.empty) return null;

  const document = snapshot.docs[0];
  const record = document.data() as StoredUser;
  const passwordHash = await hashPassword(password, record.salt);

  if (passwordHash !== record.passwordHash) return null;

  return toAuthUser(document.id, record);
}

export async function getSessionUser(
  userId: string
): Promise<AuthUser | null> {
  const db = getFirebaseDb();
  if (!db) return null;

  const snapshot = await getDoc(doc(db, USERS_COLLECTION, userId));
  if (!snapshot.exists()) return null;

  return toAuthUser(snapshot.id, snapshot.data() as StoredUser);
}

/**
 * Tanam akun awal sekali saja ketika koleksi users masih kosong.
 */
export async function ensureDefaultUsers(): Promise<void> {
  const db = getFirebaseDb();
  if (!db) return;

  const existing = await getDocs(
    query(collection(db, USERS_COLLECTION), limit(1))
  );
  if (!existing.empty) return;

  const defaults: Array<{
    username: string;
    email: string;
    password: string;
    role: UserRole;
  }> = [
    { username: "admin", email: "admin@app.com", password: "admin", role: "admin" },
    {
      username: "citizen_joe",
      email: "joe@email.com",
      password: "password",
      role: "user",
    },
    {
      username: "surveyor_mike",
      email: "mike@email.com",
      password: "password",
      role: "surveyor",
    },
  ];

  for (const account of defaults) {
    await createUser(
      account.username,
      account.email,
      account.password,
      account.role
    );
  }
}

export interface LegacyUser {
  username: string;
  email: string;
  password?: string;
  role?: UserRole;
}

/**
 * Migrasi akun lama dari localStorage ke Firestore (sekali saja,
 * hanya jika koleksi users masih kosong).
 */
export async function migrateLegacyUsers(
  legacyUsers: LegacyUser[]
): Promise<void> {
  const db = getFirebaseDb();
  if (!db || legacyUsers.length === 0) return;

  const existing = await getDocs(
    query(collection(db, USERS_COLLECTION), limit(1))
  );
  if (!existing.empty) return;

  for (const legacy of legacyUsers) {
    if (!legacy.username || !legacy.email || !legacy.password) continue;
    await createUser(
      legacy.username,
      legacy.email,
      legacy.password,
      legacy.role ?? "user"
    );
  }
}

export async function updateUserInFirestore(
  userId: string,
  username: string,
  email: string,
  password?: string
): Promise<{ success: boolean; message: string }> {
  const db = getFirebaseDb();
  if (!db) {
    return { success: false, message: "Firebase belum dikonfigurasi." };
  }

  try {
    const userRef = doc(db, USERS_COLLECTION, userId);
    const snapshot = await getDoc(userRef);
    if (!snapshot.exists()) {
      return { success: false, message: "Pengguna tidak ditemukan." };
    }

    const updates: Record<string, any> = { username, email };
    if (password && password.trim() !== '') {
      const record = snapshot.data() as StoredUser;
      const salt = record.salt || generateSalt();
      const passwordHash = await hashPassword(password, salt);
      updates.salt = salt;
      updates.passwordHash = passwordHash;
    }

    await updateDoc(userRef, stripUndefined(updates));
    return { success: true, message: "Akun berhasil diperbarui." };
  } catch (error) {
    console.error("Gagal memperbarui akun:", error);
    return { success: false, message: "Gagal memperbarui akun." };
  }
}
