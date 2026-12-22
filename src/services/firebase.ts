import { initializeApp, type FirebaseApp } from 'firebase/app';
import { getAuth, signInAnonymously, type User } from 'firebase/auth';
import { getDatabase, type Database } from 'firebase/database';

const config = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  databaseURL: import.meta.env.VITE_FIREBASE_DATABASE_URL,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID,
};

let app: FirebaseApp | null = null;
let db: Database | null = null;
let authPromise: Promise<User> | null = null;

export function isFirebaseConfigured(): boolean {
  return Boolean(config.apiKey && config.databaseURL && config.projectId);
}

function getApp(): FirebaseApp {
  if (!isFirebaseConfigured()) {
    throw new Error('Firebase is not configured. Set the VITE_FIREBASE_* variables in .env.local.');
  }
  if (!app) app = initializeApp(config);
  return app;
}

export function getDb(): Database {
  if (!db) db = getDatabase(getApp(), config.databaseURL);
  return db;
}

/** Signs in anonymously once and returns the user; database rules require auth. */
export function ensureAuth(): Promise<User> {
  if (!authPromise) {
    authPromise = signInAnonymously(getAuth(getApp()))
      .then((cred) => cred.user)
      .catch((err) => {
        authPromise = null;
        throw err;
      });
  }
  return authPromise;
}
