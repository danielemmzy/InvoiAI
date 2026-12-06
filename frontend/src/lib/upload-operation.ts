export interface UploadOperationDescriptor {
  files: readonly File[];
  fields: Readonly<Record<string, string | boolean | undefined>>;
}

export class UploadOperationRegistry {
  private readonly fileIds = new WeakMap<File, number>();
  private readonly keys = new Map<string, string>();
  private readonly createKey: () => string;
  private nextFileId = 1;

  constructor(createKey: () => string = createSecureOperationKey) {
    this.createKey = createKey;
  }

  getOrCreate(operation: UploadOperationDescriptor): string {
    const fingerprint = this.fingerprint(operation);
    const existing = this.keys.get(fingerprint);
    if (existing) return existing;

    const key = this.createKey();
    this.keys.set(fingerprint, key);
    return key;
  }

  complete(operation: UploadOperationDescriptor): void {
    this.keys.delete(this.fingerprint(operation));
  }

  private fingerprint(operation: UploadOperationDescriptor): string {
    const fileIds = operation.files.map((file) => {
      const existing = this.fileIds.get(file);
      if (existing) return existing;

      const next = this.nextFileId++;
      this.fileIds.set(file, next);
      return next;
    });
    const fields = Object.entries(operation.fields).sort(([left], [right]) => left.localeCompare(right));
    return JSON.stringify({ fileIds, fields });
  }
}

function createSecureOperationKey(): string {
  if (!globalThis.crypto?.randomUUID) {
    throw new Error("Secure upload operation IDs are unavailable in this browser.");
  }
  return globalThis.crypto.randomUUID();
}
