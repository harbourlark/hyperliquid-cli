import {
  WebsocketClient,
  type AllDexsClearinghouseStateEvent,
  type DefaultLogger,
  type WebsocketMessageEvent,
} from "@siebly/hyperliquid-api";
import { describeError } from "./errors.js";

export type AllDexStates = AllDexsClearinghouseStateEvent["clearinghouseStates"];

export interface WalletSnapshotReader {
  load(address: string): Promise<AllDexStates>;
  close(): void;
}

const silentLogger: DefaultLogger = { trace: () => {}, info: () => {}, error: () => {} };

/** Lazily open one public SDK WebSocket and collect initial all-DEX account snapshots. */
export function createWalletSnapshotReader(
  options: { testnet?: boolean; timeoutMs?: number } = {},
): WalletSnapshotReader {
  let ws: WebsocketClient | null = null;
  let closed = false;
  let failure: Error | null = null;
  const pending = new Map<string, {
    resolve(states: AllDexStates): void;
    reject(err: Error): void;
  }>();

  function getClient(): WebsocketClient {
    if (ws) return ws;
    const client = new WebsocketClient(
      { testnet: options.testnet ?? false, autoReconnect: false },
      silentLogger,
    );
    client.on("message", (event: WebsocketMessageEvent) => {
      if (event.channel !== "allDexsClearinghouseState") return;
      const user = event.data.user.toLowerCase();
      pending.get(user)?.resolve(event.data.clearinghouseStates);
    });
    client.on("exception", (err: unknown) => {
      failure = new Error("Hyperliquid WebSocket: " + describeError(err));
      for (const p of [...pending.values()]) p.reject(failure);
    });
    ws = client;
    return client;
  }

  return {
    async load(address: string): Promise<AllDexStates> {
      const user = address.toLowerCase();
      if (closed) throw new Error("Portfolio WebSocket reader is closed.");
      if (failure) throw failure;
      if (pending.has(user)) throw new Error("A portfolio snapshot is already pending for this address.");
      const client = getClient();
      const subscription = { type: "allDexsClearinghouseState" as const, user };
      try {
        return await new Promise<AllDexStates>((resolve, reject) => {
          const timer = setTimeout(() => {
            failure = new Error("Timed out waiting for the Hyperliquid all-DEX account snapshot.");
            finish();
            reject(failure);
          }, options.timeoutMs ?? 10000);
          const finish = () => {
            clearTimeout(timer);
            pending.delete(user);
          };
          pending.set(user, {
            resolve(states) {
              finish();
              resolve(states);
            },
            reject(err) {
              finish();
              reject(err);
            },
          });
          client.subscribe(subscription).catch((err: unknown) => {
            failure = new Error("Hyperliquid WebSocket: " + describeError(err));
            pending.get(user)?.reject(failure);
          });
        });
      } finally {
        if (!closed) {
          // Stop updates for this account while other subaccounts are still loading.
          void client.unsubscribe(subscription).catch(() => {});
        }
      }
    },
    close() {
      if (closed) return;
      closed = true;
      for (const p of [...pending.values()]) p.reject(new Error("Portfolio WebSocket reader is closed."));
      ws?.closeAll();
    },
  };
}
