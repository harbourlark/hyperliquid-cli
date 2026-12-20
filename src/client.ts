import { RestClient } from "@siebly/hyperliquid-api";

export interface ClientConfig {
  testnet?: boolean;
  privateKey?: string;
  accountAddress?: string;
}

export function createClient(config: ClientConfig = {}): RestClient {
  const testnet =
    config.testnet ??
    (process.env.HYPERLIQUID_TESTNET?.toLowerCase() === "true");
  const privateKey = config.privateKey ?? (process.env.HYPERLIQUID_PRIVATE_KEY || undefined);
  const accountAddress =
    config.accountAddress ?? (process.env.HYPERLIQUID_ACCOUNT_ADDRESS || undefined);

  return new RestClient({
    testnet,
    privateKey,
    accountAddress,
  });
}

export function requirePrivateKey(config: ClientConfig): string {
  const key = config.privateKey ?? process.env.HYPERLIQUID_PRIVATE_KEY;
  if (!key || !key.trim()) {
    throw new Error(
      "HYPERLIQUID_PRIVATE_KEY is required when --live is passed. Omit --live to run a dry-run check without signing.",
    );
  }
  return key.trim();
}

export async function resolveReadAddress(
  client: RestClient,
  explicitAddress?: string,
): Promise<string> {
  const addr = explicitAddress ?? process.env.HYPERLIQUID_ACCOUNT_ADDRESS;
  if (addr && addr.trim()) {
    return addr.trim();
  }
  if (process.env.HYPERLIQUID_PRIVATE_KEY?.trim()) {
    return client.getAccountAddress();
  }
  throw new Error(
    "Provide --address 0x... or set HYPERLIQUID_ACCOUNT_ADDRESS (or HYPERLIQUID_PRIVATE_KEY) to query account data.",
  );
}
