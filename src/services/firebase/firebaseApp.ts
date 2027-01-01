import {
  getApp,
  getApps,
  initializeApp,
  type FirebaseApp,
  type FirebaseOptions,
} from 'firebase/app';
import { getDatabase, type Database } from 'firebase/database';
import { getFirestore, type Firestore } from 'firebase/firestore';

export interface FirebaseServices {
  app: FirebaseApp;
  rtdb: Database;
  firestore: Firestore;
}

export interface FirebaseConfigStatus {
  configured: boolean;
  missingKeys: string[];
  databaseUrl: string | null;
  projectId: string | null;
  reason: string | null;
}

const REQUIRED_ENV_KEYS = [
  'VITE_FIREBASE_API_KEY',
  'VITE_FIREBASE_DATABASE_URL',
  'VITE_FIREBASE_PROJECT_ID',
  'VITE_FIREBASE_APP_ID',
] as const;

const PLACEHOLDER_PATTERNS: ReadonlyArray<RegExp> = [
  /^your_/i,
  /your_project/i,
  /your_api_key/i,
  /^123456789012$/,
  /abcdef1234567890/i,
];

function readEnvValue(key: keyof ImportMetaEnv): string | null {
  const raw = import.meta.env[key];
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (PLACEHOLDER_PATTERNS.some((pattern) => pattern.test(trimmed))) {
    return null;
  }
  return trimmed;
}

function buildFirebaseOptions(): {
  options: FirebaseOptions | null;
  status: FirebaseConfigStatus;
} {
  const apiKey = readEnvValue('VITE_FIREBASE_API_KEY');
  const authDomain = readEnvValue('VITE_FIREBASE_AUTH_DOMAIN');
  const databaseURL = readEnvValue('VITE_FIREBASE_DATABASE_URL');
  const projectId = readEnvValue('VITE_FIREBASE_PROJECT_ID');
  const storageBucket = readEnvValue('VITE_FIREBASE_STORAGE_BUCKET');
  const messagingSenderId = readEnvValue('VITE_FIREBASE_MESSAGING_SENDER_ID');
  const appId = readEnvValue('VITE_FIREBASE_APP_ID');

  const resolvedMap: Record<(typeof REQUIRED_ENV_KEYS)[number], string | null> =
    {
      VITE_FIREBASE_API_KEY: apiKey,
      VITE_FIREBASE_DATABASE_URL: databaseURL,
      VITE_FIREBASE_PROJECT_ID: projectId,
      VITE_FIREBASE_APP_ID: appId,
    };

  const missingKeys = REQUIRED_ENV_KEYS.filter(
    (key) => resolvedMap[key] === null,
  );

  if (missingKeys.length > 0) {
    return {
      options: null,
      status: {
        configured: false,
        missingKeys: [...missingKeys],
        databaseUrl: databaseURL,
        projectId,
        reason: `Konfigurasi Firebase belum lengkap di .env (${missingKeys.join(', ')}). Menggunakan Simulator Mode secara otomatis.`,
      },
    };
  }

  const options: FirebaseOptions = {
    apiKey: apiKey!,
    databaseURL: databaseURL!,
    projectId: projectId!,
    appId: appId!,
    ...(authDomain ? { authDomain } : {}),
    ...(storageBucket ? { storageBucket } : {}),
    ...(messagingSenderId ? { messagingSenderId } : {}),
  };

  return {
    options,
    status: {
      configured: true,
      missingKeys: [],
      databaseUrl: databaseURL,
      projectId,
      reason: null,
    },
  };
}

let cachedServices: FirebaseServices | null = null;
let lastInitError: string | null = null;

/**
 * Evaluates `.env` configuration without initializing Firebase SDK or opening
 * any network sockets (safe to call in Simulator Mode with 0 quota usage).
 */
export function getFirebaseConfigStatus(): FirebaseConfigStatus {
  return buildFirebaseOptions().status;
}

export function isFirebaseConfigured(): boolean {
  return buildFirebaseOptions().status.configured;
}

export function getFirebaseInitError(): string | null {
  return lastInitError;
}

/**
 * Lazily initializes Firebase App, Realtime Database, and Cloud Firestore.
 * Returns `null` when `.env` is missing/incomplete so the app gracefully falls
 * back to local Simulator Mode without throwing runtime errors.
 */
export function getFirebaseServices(): FirebaseServices | null {
  if (cachedServices) {
    return cachedServices;
  }

  const { options, status } = buildFirebaseOptions();
  if (!options || !status.configured) {
    lastInitError = status.reason;
    return null;
  }

  try {
    const app = getApps().length > 0 ? getApp() : initializeApp(options);
    const rtdb = getDatabase(app);
    const firestore = getFirestore(app);

    cachedServices = { app, rtdb, firestore };
    lastInitError = null;
    return cachedServices;
  } catch (err) {
    lastInitError =
      err instanceof Error
        ? `Gagal menginisialisasi Firebase SDK: ${err.message}`
        : 'Gagal menginisialisasi Firebase SDK.';
    return null;
  }
}
