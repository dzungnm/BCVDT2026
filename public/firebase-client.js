import { initializeApp } from 'https://www.gstatic.com/firebasejs/11.3.1/firebase-app.js';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signOut,
  onAuthStateChanged,
} from 'https://www.gstatic.com/firebasejs/11.3.1/firebase-auth.js';
import {
  getFirestore,
  doc,
  onSnapshot,
  setDoc,
} from 'https://www.gstatic.com/firebasejs/11.3.1/firebase-firestore.js';

export const OperationType = {
  CREATE: 'create',
  UPDATE: 'update',
  DELETE: 'delete',
  LIST: 'list',
  GET: 'get',
  WRITE: 'write',
};

let appInstance = null;
let authInstance = null;
let dbInstance = null;

export async function initFirebaseClient() {
  // Normalize 127.0.0.1 to localhost for Firebase Auth authorized domains
  const standaloneUrl = new URL(window.location.href);
  if (standaloneUrl.hostname === '127.0.0.1') {
    standaloneUrl.hostname = 'localhost';
    window.location.replace(standaloneUrl.toString());
    return null;
  }

  const res = await fetch('/api/public-config');
  if (!res.ok) throw new Error('Không thể tải cấu hình hệ thống.');
  const cfg = await res.json();

  appInstance = initializeApp(cfg);
  authInstance = getAuth(appInstance);
  dbInstance = getFirestore(appInstance, cfg.firestoreDatabaseId);
  return { app: appInstance, auth: authInstance, db: dbInstance, standaloneUrl: standaloneUrl.toString() };
}

export function handleFirestoreError(error, operationType, path) {
  const u = authInstance?.currentUser;
  const errInfo = {
    error: error instanceof Error ? error.message : String(error),
    operationType,
    path,
    authInfo: {
      userId: u?.uid || null,
      email: u?.email || null,
      emailVerified: u?.emailVerified ?? null,
      isAnonymous: u?.isAnonymous ?? null,
      tenantId: u?.tenantId || null,
      providerInfo: u?.providerData?.map((p) => ({ providerId: p.providerId, email: p.email })) || [],
    },
  };
  console.error('Firestore Error:', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export async function signInWithGoogle() {
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  return signInWithPopup(authInstance, provider);
}

export async function signOutUser() {
  return signOut(authInstance);
}

export function watchAuth(cb) {
  return onAuthStateChanged(authInstance, cb);
}

export function subscribeUserWorkspace(uid, onData) {
  const path = `userWorkspaces/${uid}`;
  const ref = doc(dbInstance, 'userWorkspaces', uid);
  return onSnapshot(
    ref,
    (snap) => {
      onData(snap.exists() ? snap.data() : null);
    },
    (err) => {
      try {
        handleFirestoreError(err, OperationType.GET, path);
      } catch (_e) {
        // Logged structurally by handleFirestoreError
      }
    }
  );
}

export async function saveUserWorkspace(uid, email, payload) {
  const path = `userWorkspaces/${uid}`;
  const ref = doc(dbInstance, 'userWorkspaces', uid);
  try {
    await setDoc(
      ref,
      {
        ownerId: uid,
        email: email || '',
        activeYear: Number(payload.activeYear) || 2026,
        activeUnit: String(payload.activeUnit || 'nv1').slice(0, 32),
        outputUnit: Number(payload.outputUnit) || 1000000,
        reportDate: String(payload.reportDate || '').slice(0, 32),
        manualAdj: payload.manualAdj || {},
        manualNote: payload.manualNote || {},
        appliedCodes: payload.appliedCodes || {},
        snapshots: Array.isArray(payload.snapshots) ? payload.snapshots.slice(-50) : [],
        updatedAt: new Date().toISOString(),
      },
      { merge: true }
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}
