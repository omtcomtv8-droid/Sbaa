import fs from 'fs';
import path from 'path';

export interface FirebaseProjectConfig {
  projectId: string;
  apiKey: string;
  firestoreDatabaseId: string;
}

export type FirestoreGetResult<T> =
  | { status: 'OK'; data: T; updateTime?: string }
  | { status: 'NOT_FOUND' }
  | { status: 'PERMISSION_DENIED'; error?: string }
  | { status: 'ERROR'; error: string };

export type FirestoreWriteResult =
  | { status: 'OK'; updateTime?: string }
  | { status: 'CONFLICT'; error: string }
  | { status: 'PERMISSION_DENIED'; error: string }
  | { status: 'ERROR'; error: string };

let cachedConfig: FirebaseProjectConfig | null = null;

export function getFirebaseProjectConfig(): FirebaseProjectConfig | null {
  if (cachedConfig) return cachedConfig;
  try {
    const cfgPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    const raw = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    if (raw?.projectId) {
      cachedConfig = {
        projectId: String(raw.projectId),
        apiKey: String(raw.apiKey || ''),
        firestoreDatabaseId: String(raw.firestoreDatabaseId || '(default)'),
      };
      return cachedConfig;
    }
  } catch (err) {
    console.warn('[FirestoreRestService] Could not read firebase-applet-config.json:', err);
  }
  return null;
}

function getDocumentsBaseUrl(): string | null {
  const cfg = getFirebaseProjectConfig();
  if (!cfg) return null;
  const dbId = encodeURIComponent(cfg.firestoreDatabaseId || '(default)');
  return `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(cfg.projectId)}/databases/${dbId}/documents`;
}

function toFirestoreValue(val: any): Record<string, any> {
  if (val === null || val === undefined) {
    return { nullValue: null };
  }
  if (typeof val === 'boolean') {
    return { booleanValue: val };
  }
  if (typeof val === 'number') {
    if (Number.isInteger(val) && Math.abs(val) <= Number.MAX_SAFE_INTEGER) {
      return { integerValue: String(val) };
    }
    return { doubleValue: Number.isFinite(val) ? val : 0 };
  }
  if (typeof val === 'string') {
    return { stringValue: val };
  }
  if (Array.isArray(val)) {
    return {
      arrayValue: {
        values: val.map((item) => toFirestoreValue(item)),
      },
    };
  }
  if (typeof val === 'object') {
    const fields: Record<string, any> = {};
    for (const [k, v] of Object.entries(val)) {
      if (v !== undefined) {
        fields[k] = toFirestoreValue(v);
      }
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(val) };
}

function fromFirestoreValue(val: any): any {
  if (!val || typeof val !== 'object') return null;
  if ('nullValue' in val) return null;
  if ('booleanValue' in val) return Boolean(val.booleanValue);
  if ('integerValue' in val) return Number(val.integerValue);
  if ('doubleValue' in val) return Number(val.doubleValue);
  if ('stringValue' in val) return String(val.stringValue);
  if ('timestampValue' in val) return String(val.timestampValue);
  if ('arrayValue' in val) {
    const arr = val.arrayValue?.values;
    return Array.isArray(arr) ? arr.map((item: any) => fromFirestoreValue(item)) : [];
  }
  if ('mapValue' in val) {
    return fromFirestoreFields(val.mapValue?.fields || {});
  }
  return null;
}

function toFirestoreFields(obj: Record<string, any>): Record<string, any> {
  const fields: Record<string, any> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) {
      fields[k] = toFirestoreValue(v);
    }
  }
  return fields;
}

function fromFirestoreFields<T = Record<string, any>>(fields: Record<string, any> | undefined): T {
  const out: Record<string, any> = {};
  if (!fields) return out as T;
  for (const [k, v] of Object.entries(fields)) {
    out[k] = fromFirestoreValue(v);
  }
  return out as T;
}

export interface FirestoreCommitWrite {
  collectionName: string;
  docId: string;
  data: Record<string, any>;
  currentDocument?: { updateTime?: string; exists?: boolean };
}

export type FirestoreCommitResult =
  | { status: 'OK'; writeResults: Array<{ updateTime?: string }> }
  | { status: 'CONFLICT'; error: string }
  | { status: 'PERMISSION_DENIED'; error: string }
  | { status: 'ERROR'; error: string };

function parseFirestoreError(rawText: string, httpStatus: number): {
  message: string;
  isPermissionDenied: boolean;
  isUnauthenticated: boolean;
  isConflict: boolean;
} {
  let apiMessage = '';
  let apiStatus = '';

  const trimmed = (rawText || '').trim();
  if (trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed);
      apiMessage = String(parsed?.error?.message || parsed?.message || '').trim();
      apiStatus = String(parsed?.error?.status || parsed?.status || '').trim();
    } catch {
      // ignore non-JSON body
    }
  } else if (trimmed && !trimmed.includes('<html') && trimmed.length < 240) {
    apiMessage = trimmed;
  }

  const combined = `${apiStatus} ${apiMessage}`.toUpperCase();
  const isUnauthenticated =
    httpStatus === 401 || combined.includes('UNAUTHENTICATED') || combined.includes('INVALID_ID_TOKEN');
  const isPermissionDenied =
    httpStatus === 403 || combined.includes('PERMISSION_DENIED') || combined.includes('INSUFFICIENT PERMISSIONS');
  const isConflict =
    httpStatus === 409 ||
    httpStatus === 412 ||
    (httpStatus === 400 && (combined.includes('FAILED_PRECONDITION') || combined.includes('ABORTED')));

  if (isUnauthenticated) {
    console.warn(`[FirestoreRest] UNAUTHENTICATED (HTTP ${httpStatus}): ${apiStatus || 'UNKNOWN'} ${apiMessage}`.slice(0, 220));
    return {
      message: 'انتهت صلاحية جلسة Google أو أن التوثيق غير صالح. يرجى إعادة ربط حساب Google والمحاولة مجدداً.',
      isPermissionDenied: true,
      isUnauthenticated: true,
      isConflict: false,
    };
  }

  if (isPermissionDenied) {
    console.warn(`[FirestoreRest] PERMISSION_DENIED (HTTP ${httpStatus}): ${apiStatus || 'PERMISSION_DENIED'} ${apiMessage}`.slice(0, 220));
    return {
      message:
        'حساب Google الحالي لا يملك صلاحية الوصول الإداري لقاعدة البيانات السحابية (PERMISSION_DENIED). يرجى استخدام حساب المالك المعتمد أو تبديل الحساب.',
      isPermissionDenied: true,
      isUnauthenticated: false,
      isConflict: false,
    };
  }

  if (isConflict) {
    return {
      message: 'تعارض في التحديث المتزامن في قاعدة البيانات السحابية.',
      isPermissionDenied: false,
      isUnauthenticated: false,
      isConflict: true,
    };
  }

  if (httpStatus === 429 || combined.includes('RESOURCE_EXHAUSTED') || combined.includes('RATE')) {
    return {
      message: 'تم تجاوز حد الطلبات المؤقت لقاعدة البيانات. يرجى الانتظار بضع ثوانٍ ثم إعادة المحاولة.',
      isPermissionDenied: false,
      isUnauthenticated: false,
      isConflict: false,
    };
  }

  return {
    message: apiMessage
      ? `تعذر إتمام العملية في قاعدة البيانات السحابية (${apiStatus || `HTTP ${httpStatus}`}).`
      : `تعذر الاتصال بقاعدة البيانات السحابية (HTTP ${httpStatus || 500}).`,
    isPermissionDenied: false,
    isUnauthenticated: false,
    isConflict: false,
  };
}

export class FirestoreRestService {
  private static instance: FirestoreRestService;

  public static getInstance(): FirestoreRestService {
    if (!FirestoreRestService.instance) {
      FirestoreRestService.instance = new FirestoreRestService();
    }
    return FirestoreRestService.instance;
  }

  public getProjectConfig(): FirebaseProjectConfig | null {
    return getFirebaseProjectConfig();
  }

  public async getDocument<T>(
    collectionName: string,
    docId: string,
    idToken?: string
  ): Promise<FirestoreGetResult<T>> {
    const baseUrl = getDocumentsBaseUrl();
    if (!baseUrl || !idToken || !docId) {
      return { status: 'ERROR', error: 'تعذر قراءة إعدادات قاعدة البيانات أو رمز التوثيق.' };
    }

    const url = `${baseUrl}/${encodeURIComponent(collectionName)}/${encodeURIComponent(docId)}`;
    try {
      const res = await fetch(url, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${idToken}`,
        },
      });

      if (res.status === 404) {
        return { status: 'NOT_FOUND' };
      }
      if (!res.ok) {
        const text = await res.text().catch(() => '');
        const parsedErr = parseFirestoreError(text, res.status);
        if (parsedErr.isPermissionDenied || res.status === 403 || res.status === 401) {
          return { status: 'PERMISSION_DENIED', error: parsedErr.message };
        }
        return { status: 'ERROR', error: parsedErr.message };
      }

      const json = await res.json();
      const data = fromFirestoreFields<T>(json.fields);
      return { status: 'OK', data, updateTime: json.updateTime };
    } catch (err: any) {
      return { status: 'ERROR', error: err?.message || 'تعذر الاتصال بقاعدة البيانات السحابية.' };
    }
  }

  public async setDocument(
    collectionName: string,
    docId: string,
    data: Record<string, any>,
    idToken?: string,
    expectedUpdateTime?: string
  ): Promise<FirestoreWriteResult> {
    const baseUrl = getDocumentsBaseUrl();
    if (!baseUrl || !idToken || !docId) {
      return { status: 'ERROR', error: 'تعذر قراءة إعدادات قاعدة البيانات أو رمز التوثيق.' };
    }

    let url = `${baseUrl}/${encodeURIComponent(collectionName)}/${encodeURIComponent(docId)}`;
    if (expectedUpdateTime) {
      url += `?currentDocument.updateTime=${encodeURIComponent(expectedUpdateTime)}`;
    }

    try {
      const res = await fetch(url, {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${idToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          fields: toFirestoreFields(data),
        }),
      });

      if (!res.ok) {
        const text = await res.text().catch(() => '');
        const parsedErr = parseFirestoreError(text, res.status);
        if (parsedErr.isConflict) {
          return { status: 'CONFLICT', error: parsedErr.message };
        }
        if (parsedErr.isPermissionDenied) {
          return { status: 'PERMISSION_DENIED', error: parsedErr.message };
        }
        return { status: 'ERROR', error: parsedErr.message };
      }

      const json = await res.json().catch(() => ({}));
      return { status: 'OK', updateTime: json.updateTime };
    } catch (err: any) {
      return { status: 'ERROR', error: err?.message || 'تعذر الحفظ في قاعدة البيانات السحابية.' };
    }
  }

  /**
   * Executes multiple writes atomically in a single Firestore :commit transaction.
   * Either all writes pass security rules & preconditions, or none are applied.
   */
  public async commitWrites(
    writes: FirestoreCommitWrite[],
    idToken?: string
  ): Promise<FirestoreCommitResult> {
    const cfg = getFirebaseProjectConfig();
    if (!cfg || !idToken || writes.length === 0) {
      return { status: 'ERROR', error: 'بيانات المعاملة السحابية غير مكتملة.' };
    }

    const dbId = cfg.firestoreDatabaseId || '(default)';
    const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(cfg.projectId)}/databases/${encodeURIComponent(dbId)}/documents:commit`;

    const formattedWrites = writes.map((w) => {
      const entry: Record<string, any> = {
        update: {
          name: `projects/${cfg.projectId}/databases/${dbId}/documents/${w.collectionName}/${w.docId}`,
          fields: toFirestoreFields(w.data),
        },
      };
      if (w.currentDocument) {
        entry.currentDocument = w.currentDocument;
      }
      return entry;
    });

    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${idToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ writes: formattedWrites }),
      });

      const text = await res.text().catch(() => '');
      if (!res.ok) {
        const parsedErr = parseFirestoreError(text, res.status);
        if (parsedErr.isConflict) {
          return { status: 'CONFLICT', error: parsedErr.message };
        }
        if (parsedErr.isPermissionDenied) {
          return { status: 'PERMISSION_DENIED', error: parsedErr.message };
        }
        return { status: 'ERROR', error: parsedErr.message };
      }

      let json: any = {};
      try {
        json = text ? JSON.parse(text) : {};
      } catch {
        json = {};
      }
      return {
        status: 'OK',
        writeResults: Array.isArray(json.writeResults) ? json.writeResults : [],
      };
    } catch (err: any) {
      return { status: 'ERROR', error: err?.message || 'تعذر تنفيذ معاملة قاعدة البيانات السحابية.' };
    }
  }

  public async deleteDocument(
    collectionName: string,
    docId: string,
    idToken?: string
  ): Promise<{ ok: boolean; permissionDenied?: boolean; error?: string }> {
    const baseUrl = getDocumentsBaseUrl();
    if (!baseUrl || !idToken || !docId) {
      return { ok: false, error: 'تعذر قراءة إعدادات قاعدة البيانات أو رمز التوثيق.' };
    }

    const url = `${baseUrl}/${encodeURIComponent(collectionName)}/${encodeURIComponent(docId)}`;
    try {
      const res = await fetch(url, {
        method: 'DELETE',
        headers: {
          Authorization: `Bearer ${idToken}`,
        },
      });
      if (res.ok || res.status === 404) {
        return { ok: true };
      }
      const text = await res.text().catch(() => '');
      const parsedErr = parseFirestoreError(text, res.status);
      return {
        ok: false,
        permissionDenied: parsedErr.isPermissionDenied,
        error: parsedErr.message,
      };
    } catch (err: any) {
      return { ok: false, error: err?.message || 'تعذر حذف المستند من قاعدة البيانات السحابية.' };
    }
  }

  public async listCollection<T>(
    collectionName: string,
    idToken?: string,
    pageSize = 300
  ): Promise<{ ok: boolean; items: T[]; permissionDenied?: boolean; error?: string }> {
    const baseUrl = getDocumentsBaseUrl();
    if (!baseUrl || !idToken) {
      return { ok: false, items: [], error: 'رمز التوثيق مطلوب لقراءة قاعدة البيانات السحابية.' };
    }

    const items: T[] = [];
    let pageToken: string | undefined;

    try {
      for (let page = 0; page < 5; page++) {
        let url = `${baseUrl}/${encodeURIComponent(collectionName)}?pageSize=${pageSize}`;
        if (pageToken) {
          url += `&pageToken=${encodeURIComponent(pageToken)}`;
        }
        const res = await fetch(url, {
          method: 'GET',
          headers: {
            Authorization: `Bearer ${idToken}`,
          },
        });
        if (!res.ok) {
          const text = await res.text().catch(() => '');
          const parsedErr = parseFirestoreError(text, res.status);
          return {
            ok: false,
            items: [],
            permissionDenied: parsedErr.isPermissionDenied,
            error: parsedErr.message,
          };
        }
        const json = await res.json();
        const docs = Array.isArray(json.documents) ? json.documents : [];
        for (const doc of docs) {
          if (doc?.fields) {
            items.push(fromFirestoreFields<T>(doc.fields));
          }
        }
        if (!json.nextPageToken) break;
        pageToken = json.nextPageToken;
      }
      return { ok: true, items };
    } catch (err: any) {
      return { ok: false, items: [], error: err?.message || 'تعذر قراءة القائمة من قاعدة البيانات السحابية.' };
    }
  }

  public async queryByField<T>(
    collectionName: string,
    fieldPath: string,
    value: string,
    idToken?: string
  ): Promise<{ ok: boolean; items: T[]; permissionDenied?: boolean; error?: string }> {
    const baseUrl = getDocumentsBaseUrl();
    if (!baseUrl || !idToken) {
      return { ok: false, items: [], error: 'رمز التوثيق مطلوب للاستعلام السحابي.' };
    }

    const url = `${baseUrl}:runQuery`;
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${idToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          structuredQuery: {
            from: [{ collectionId: collectionName }],
            where: {
              fieldFilter: {
                field: { fieldPath },
                op: 'EQUAL',
                value: { stringValue: value },
              },
            },
          },
        }),
      });
      if (!res.ok) {
        const text = await res.text().catch(() => '');
        const parsedErr = parseFirestoreError(text, res.status);
        return {
          ok: false,
          items: [],
          permissionDenied: parsedErr.isPermissionDenied,
          error: parsedErr.message,
        };
      }
      const rows = await res.json();
      const items: T[] = [];
      if (Array.isArray(rows)) {
        for (const row of rows) {
          if (row?.document?.fields) {
            items.push(fromFirestoreFields<T>(row.document.fields));
          }
        }
      }
      return { ok: true, items };
    } catch (err: any) {
      return { ok: false, items: [], error: err?.message || 'تعذر تنفيذ الاستعلام في قاعدة البيانات السحابية.' };
    }
  }
}

export const firestoreRest = FirestoreRestService.getInstance();
