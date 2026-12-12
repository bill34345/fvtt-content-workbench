import { describe, expect, test } from 'bun:test';
import {
  ForgeSourceLibraryConflictError,
  ManagedForgeSourceLibrary,
  emptyForgeSourceLibrary,
  type ForgeSourceLibraryV1,
} from '@fvtt-json-generator/forge-browser-runtime/source-library';
import { IndexedDbForgeSourceLibraryStore } from '@fvtt-json-generator/forge-browser-runtime/source-library-indexed-db';

describe('Forge IndexedDB source library adapter', () => {
  test('reopens a spell draft and its edited source only in the originating world and GM scope', async () => {
    const factory = new FakeIndexedDbFactory();
    const open = (scopeId: string) => new ManagedForgeSourceLibrary(
      new IndexedDbForgeSourceLibraryStore(scopeId, factory as unknown as IDBFactory, undefined),
    );
    const writer = open('world:gm');
    const original = { objectKind: 'spell', mode: 'spell', sourceLabel: 'Spark', rawSource: '', original: 'One spark' } as const;
    await writer.saveDocument(original);
    await writer.saveDocument({ ...original, rawSource: '---\nkind: spell\nidentifier: spark\n---\nA spark' });
    writer.close();
    const reader = open('world:gm');
    const otherGm = open('world:other');
    const otherWorld = open('other:gm');
    try {
      const { sources } = await reader.load();
      expect(sources).toHaveLength(2);
      expect(sources.find(entry => !entry.rawSource)).toMatchObject(original);
      expect(sources.find(entry => entry.rawSource)).toMatchObject({ original: original.original });
      expect((await otherGm.load()).sources).toEqual([]);
      expect((await otherWorld.load()).sources).toEqual([]);
    } finally {
      reader.close();
      otherGm.close();
      otherWorld.close();
    }
  });

  test('commits a strict envelope, reloads it, and rejects a stale optimistic revision', async () => {
    const factory = new FakeIndexedDbFactory();
    const store = new IndexedDbForgeSourceLibraryStore('world:user', factory as unknown as IDBFactory, undefined);
    const first = stateAt(1);
    await store.replace(0, first);
    expect(await store.load()).toEqual(first);
    await expect(store.replace(0, stateAt(2))).rejects.toThrow(ForgeSourceLibraryConflictError);
    expect((await store.load()).revision).toBe(1);
    expect(factory.openDatabases).toBe(factory.closedDatabases);
  });

  test('waits for transaction failure, maps quota errors, and preserves the committed envelope', async () => {
    const factory = new FakeIndexedDbFactory();
    const store = new IndexedDbForgeSourceLibraryStore('world:user', factory as unknown as IDBFactory, undefined);
    await store.replace(0, stateAt(1));
    factory.failNextPutWithQuota = true;
    await expect(store.replace(1, stateAt(2))).rejects.toThrow(/quota.*previous library is unchanged/iu);
    expect((await store.load()).revision).toBe(1);
  });

  test('aborts when authority changes during the IndexedDB read and before put', async () => {
    const factory = new FakeIndexedDbFactory();
    const store = new IndexedDbForgeSourceLibraryStore('world:user', factory as unknown as IDBFactory, undefined);
    await store.replace(0, stateAt(1));
    let authorized = true;
    factory.beforeNextGetSuccess = () => { authorized = false; };
    await expect(store.replace(1, stateAt(2), () => {
      if (!authorized) throw new Error('GM authority changed during IndexedDB transaction.');
    })).rejects.toThrow(/authority changed/u);
    expect((await store.load()).revision).toBe(1);
  });

  test('notifies local and same-scope peers only, then suppresses all notifications after close', async () => {
    const factory = new FakeIndexedDbFactory();
    const channels = new FakeChannelHub();
    const first = new IndexedDbForgeSourceLibraryStore('world:user', factory as unknown as IDBFactory, channels.create);
    const peer = new IndexedDbForgeSourceLibraryStore('world:user', factory as unknown as IDBFactory, channels.create);
    const other = new IndexedDbForgeSourceLibraryStore('world:other', factory as unknown as IDBFactory, channels.create);
    let localNotices = 0;
    let peerNotices = 0;
    let otherNotices = 0;
    first.subscribe(() => { localNotices += 1; });
    peer.subscribe(() => { peerNotices += 1; });
    other.subscribe(() => { otherNotices += 1; });
    await first.replace(0, stateAt(1));
    await tick();
    expect({ localNotices, peerNotices, otherNotices }).toEqual({ localNotices: 1, peerNotices: 1, otherNotices: 0 });

    first.close();
    peer.close();
    other.close();
    await first.replace(1, stateAt(2));
    await tick();
    expect({ localNotices, peerNotices, otherNotices }).toEqual({ localNotices: 1, peerNotices: 1, otherNotices: 0 });
    expect(channels.postAfterClose).toBe(0);
  });
});

function stateAt(revision: number): ForgeSourceLibraryV1 {
  return {
    ...emptyForgeSourceLibrary(),
    revision,
    updatedAt: `2026-08-30T08:0${revision}:00.000Z`,
  };
}

function tick(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

class FakeIndexedDbFactory {
  readonly values = new Map<IDBValidKey, string>();
  hasStore = false;
  failNextPutWithQuota = false;
  beforeNextGetSuccess: (() => void) | undefined;
  openDatabases = 0;
  closedDatabases = 0;

  open(): IDBOpenDBRequest {
    const request = requestObject<IDBDatabase>() as IDBOpenDBRequest;
    queueMicrotask(() => {
      const database = new FakeDatabase(this);
      this.openDatabases += 1;
      Object.defineProperty(request, 'result', { configurable: true, value: database });
      if (!this.hasStore) request.onupgradeneeded?.(new Event('upgradeneeded') as IDBVersionChangeEvent);
      request.onsuccess?.(new Event('success'));
    });
    return request;
  }
}

class FakeDatabase {
  readonly objectStoreNames: Pick<DOMStringList, 'contains'> = { contains: () => this.owner.hasStore };
  private closed = false;

  constructor(private readonly owner: FakeIndexedDbFactory) {}

  createObjectStore(): IDBObjectStore {
    this.owner.hasStore = true;
    return {} as IDBObjectStore;
  }

  transaction(_name: string, mode: IDBTransactionMode): IDBTransaction {
    if (this.closed) throw new DOMException('Database is closed.', 'InvalidStateError');
    return new FakeTransaction(this.owner, mode) as unknown as IDBTransaction;
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.owner.closedDatabases += 1;
  }
}

class FakeTransaction {
  oncomplete: ((this: IDBTransaction, event: Event) => unknown) | null = null;
  onabort: ((this: IDBTransaction, event: Event) => unknown) | null = null;
  onerror: ((this: IDBTransaction, event: Event) => unknown) | null = null;
  error: DOMException | null = null;
  private pending = 0;
  private completionScheduled = false;
  private active = true;

  constructor(private readonly owner: FakeIndexedDbFactory, private readonly mode: IDBTransactionMode) {}

  objectStore(): IDBObjectStore {
    return {
      get: (key: IDBValidKey) => this.request(() => {
        const hook = this.owner.beforeNextGetSuccess;
        this.owner.beforeNextGetSuccess = undefined;
        hook?.();
        return this.owner.values.get(key);
      }),
      put: (value: string, key: IDBValidKey) => this.request(() => {
        if (this.mode !== 'readwrite') throw new DOMException('Readonly transaction.', 'ReadOnlyError');
        if (this.owner.failNextPutWithQuota) {
          this.owner.failNextPutWithQuota = false;
          throw new DOMException('Quota exceeded.', 'QuotaExceededError');
        }
        this.owner.values.set(key, value);
        return key;
      }),
    } as IDBObjectStore;
  }

  abort(): void {
    if (!this.active) return;
    this.active = false;
    queueMicrotask(() => this.onabort?.call(this as unknown as IDBTransaction, new Event('abort')));
  }

  private request<T>(operation: () => T): IDBRequest<T> {
    const request = requestObject<T>();
    this.pending += 1;
    queueMicrotask(() => {
      if (!this.active) return;
      try {
        Object.defineProperty(request, 'result', { configurable: true, value: operation() });
        request.onsuccess?.(new Event('success'));
      } catch (error) {
        this.error = error instanceof DOMException ? error : new DOMException(String(error), 'UnknownError');
        this.active = false;
        this.onerror?.call(this as unknown as IDBTransaction, new Event('error'));
      } finally {
        this.pending -= 1;
        this.scheduleCompletion();
      }
    });
    return request;
  }

  private scheduleCompletion(): void {
    if (!this.active || this.pending !== 0 || this.completionScheduled) return;
    this.completionScheduled = true;
    setTimeout(() => {
      this.completionScheduled = false;
      if (!this.active || this.pending !== 0) return;
      this.active = false;
      this.oncomplete?.call(this as unknown as IDBTransaction, new Event('complete'));
    }, 0);
  }
}

function requestObject<T>(): IDBRequest<T> {
  return {
    result: undefined as T,
    error: null,
    onsuccess: null,
    onerror: null,
  } as unknown as IDBRequest<T>;
}

class FakeChannelHub {
  private readonly channels = new Set<FakeChannel>();
  postAfterClose = 0;

  readonly create = (name: string): BroadcastChannel => {
    const channel = new FakeChannel(name, this);
    this.channels.add(channel);
    return channel as unknown as BroadcastChannel;
  };

  broadcast(sender: FakeChannel, data: unknown): void {
    if (sender.closed) {
      this.postAfterClose += 1;
      throw new DOMException('BroadcastChannel is closed.', 'InvalidStateError');
    }
    for (const channel of this.channels) {
      if (channel !== sender && !channel.closed && channel.name === sender.name) {
        queueMicrotask(() => channel.onmessage?.({ data } as MessageEvent));
      }
    }
  }

  close(channel: FakeChannel): void {
    this.channels.delete(channel);
  }
}

class FakeChannel {
  onmessage: ((event: MessageEvent) => unknown) | null = null;
  closed = false;

  constructor(readonly name: string, private readonly hub: FakeChannelHub) {}

  postMessage(data: unknown): void {
    this.hub.broadcast(this, data);
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.hub.close(this);
  }
}
