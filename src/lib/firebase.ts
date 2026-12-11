import { getApp, getApps, initializeApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider } from 'firebase/auth';
import {
  doc,
  getDocFromServer,
  getFirestore,
  initializeFirestore,
  type Firestore,
} from 'firebase/firestore';
import {
  doc as liteDoc,
  getDoc as liteGetDoc,
  getFirestore as getLiteFirestore,
  type Firestore as LiteFirestore,
} from 'firebase/firestore/lite';
import firebaseConfig from '../../firebase-applet-config.json';
import { toHumanReadableError } from './errorUtils';

const app = getApps().length ? getApp() : initializeApp(firebaseConfig);

function createFirestoreClient(): Firestore {
  try {
    return initializeFirestore(
      app,
      {
        experimentalForceLongPolling: true,
      },
      firebaseConfig.firestoreDatabaseId
    );
  } catch {
    return getFirestore(app, firebaseConfig.firestoreDatabaseId);
  }
}

export const db = createFirestoreClient();
export const liteDb: LiteFirestore = getLiteFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export const BOOTSTRAP_ADMIN_EMAIL = 'trabap833@gmail.com';

let preferLiteTransport = false;

export function shouldPreferLiteTransport(): boolean {
  return preferLiteTransport;
}

export function setPreferLiteTransport(val: boolean): void {
  preferLiteTransport = val;
}

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: toHumanReadableError(error, 'Database operation failed.'),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export async function testConnection(): Promise<void> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    const msg = error instanceof Error ? error.message.toLowerCase() : String(error).toLowerCase();
    if (msg.includes('the client is offline') || msg.includes('unavailable')) {
      try {
        await liteGetDoc(liteDoc(liteDb, 'test', 'connection'));
        // WebChannel stream is blocked on this network, but REST/Lite Firestore works cleanly.
        preferLiteTransport = true;
      } catch (liteErr) {
        const liteMsg = liteErr instanceof Error ? liteErr.message.toLowerCase() : String(liteErr).toLowerCase();
        if (liteMsg.includes('the client is offline') || liteMsg.includes('unavailable') || liteMsg.includes('network')) {
          console.error('Please check your Firebase configuration.');
        }
      }
    }
  }
}

if (typeof window !== 'undefined') {
  void testConnection();
}
