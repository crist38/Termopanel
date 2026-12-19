import { initializeApp, getApps } from 'firebase/app';
import { getAuth, GoogleAuthProvider } from 'firebase/auth';
import { connectFirestoreEmulator, getFirestore } from 'firebase/firestore';
import { getStorage } from 'firebase/storage';


const firebaseConfig = {
    apiKey: process.env.NEXT_PUBLIC_FIREBASE_API_KEY || 'AIzaSyDummyKeyForFallback1234567890',
    authDomain: process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN || 'localhost',
    projectId: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID || 'cotizador-termopaneles',
    storageBucket: process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET || 'cotizador-termopaneles.appspot.com',
    messagingSenderId: process.env.NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID || '123456789',
    appId: process.env.NEXT_PUBLIC_FIREBASE_APP_ID || '1:123456789:web:dummy',
    measurementId: process.env.NEXT_PUBLIC_FIREBASE_MEASUREMENT_ID
};

const app = !getApps().length ? initializeApp(firebaseConfig) : (getApps()[0]);

export const auth = getAuth(app);
export const db = getFirestore(app);
export const storage = getStorage(app);
export const googleProvider = new GoogleAuthProvider();

// Desarrollo y pruebas: NEXT_PUBLIC_FIRESTORE_EMULATOR_HOST="127.0.0.1:8080" usa el emulador de Firestore
const emulador = process.env.NEXT_PUBLIC_FIRESTORE_EMULATOR_HOST;
if (emulador && !(globalThis as any).__firestoreEmulador) {
    const [host, port] = emulador.split(':');
    connectFirestoreEmulator(db, host, Number(port) || 8080);
    (globalThis as any).__firestoreEmulador = true;
}
