// lib/firebase.js
import { getApp, getApps, initializeApp } from 'firebase/app';
import { connectAuthEmulator, getAuth } from 'firebase/auth';
import { connectFirestoreEmulator, getFirestore } from 'firebase/firestore';

const firebaseConfig = {
  apiKey: process.env.NEXT_PUBLIC_FIREBASE_API_KEY,
  authDomain: process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN,
  projectId: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID,
  storageBucket: process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: process.env.NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID,
  appId: process.env.NEXT_PUBLIC_FIREBASE_APP_ID,
};

let authEmulatorConnected = false;
let firestoreEmulatorConnected = false;

export function isFirebaseClientConfigured() {
  return Boolean(
    firebaseConfig.apiKey &&
      firebaseConfig.authDomain &&
      firebaseConfig.projectId &&
      firebaseConfig.appId
  );
}

export function getFirebaseClientApp() {
  if (!isFirebaseClientConfigured()) {
    return null;
  }
  return getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
}

export function getFirebaseClientAuth() {
  if (typeof window === 'undefined') {
    return null;
  }
  const app = getFirebaseClientApp();
  if (!app) {
    return null;
  }
  const auth = getAuth(app);
  const emulatorHost = process.env.NEXT_PUBLIC_FIREBASE_AUTH_EMULATOR_HOST;
  if (emulatorHost && !authEmulatorConnected) {
    const url = emulatorHost.startsWith('http')
      ? emulatorHost
      : `http://${emulatorHost}`;
    connectAuthEmulator(auth, url, { disableWarnings: true });
    authEmulatorConnected = true;
  }
  return auth;
}

export function getFirebaseClientDb() {
  const app = getFirebaseClientApp();
  if (!app) {
    return null;
  }
  const db = getFirestore(app);
  const emulatorHost = process.env.NEXT_PUBLIC_FIREBASE_FIRESTORE_EMULATOR_HOST;
  if (emulatorHost && !firestoreEmulatorConnected) {
    const [host, portStr] = emulatorHost.replace(/^https?:\/\//, '').split(':');
    const port = Number(portStr) || 8080;
    connectFirestoreEmulator(db, host, port);
    firestoreEmulatorConnected = true;
  }
  return db;
}
