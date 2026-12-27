/** The few parts of Chrome's extension interface that are used here (instead of a package with all of it). */
declare namespace chrome {
  interface Changes { [key: string]: { oldValue?: unknown; newValue?: unknown } }
  interface Port { name: string; onDisconnect: { addListener(f: () => void): void } }
  namespace storage {
    const local: { get(keys: string | string[] | null): Promise<Record<string, unknown>>; set(items: Record<string, unknown>): Promise<void>; remove(keys: string | string[]): Promise<void> };
    const onChanged: { addListener(f: (changes: Changes) => void): void };
  }
  namespace offscreen { function createDocument(o: { url: string; reasons: string[]; justification: string }): Promise<void>; function closeDocument(): Promise<void> }
  namespace tabCapture { function getMediaStreamId(o: { targetTabId: number }): Promise<string> }
  namespace alarms {
    function get(name: string): Promise<unknown>;
    function create(name: string, o: { periodInMinutes: number }): Promise<void>;
    const onAlarm: { addListener(f: () => void): void };
  }
  namespace runtime {
    const id: string | undefined;
    const lastError: unknown;
    function getURL(path: string): string;
    function getContexts(o: { contextTypes: string[] }): Promise<unknown[]>;
    function sendMessage(m: unknown): Promise<any>;
    function connect(o: { name: string }): Port;
    const onMessage: { addListener(f: (m: any, from: { id?: string; tab?: { id?: number } }, reply: (r: unknown) => void) => boolean): void };
    const onConnect: { addListener(f: (p: Port) => void): void };
    const onStartup: { addListener(f: () => void): void };
    const onInstalled: { addListener(f: () => void): void };
  }
}
