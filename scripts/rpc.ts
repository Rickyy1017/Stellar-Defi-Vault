import { execFileSync } from "node:child_process";
import { Networks, rpc, type FeeBumpTransaction, type Transaction } from "@stellar/stellar-sdk";

const backoff = (attempt: number) => Math.floor(Math.random() * Math.min(4_000, 250 * 2 ** attempt));
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Keep the caller's primary endpoint first. Use backups on the same Stellar network. */
export function rpcUrls(primary?: string, backups = process.env.RPC_URLS): string[] {
  return [...new Set([primary, ...(backups?.split(",") ?? [])].flatMap((url) => {
    const value = url?.trim();
    return value ? [value] : [];
  }))];
}

export function isRetryable(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  const err = error as {
    response?: { status?: number }; status?: number; code?: string | number;
    name?: string; cause?: unknown;
  };
  const status = err.response?.status ?? err.status;
  if (status !== undefined) return status === 408 || status === 429 || status >= 500;
  return err.code === -32603 || err.name === "TimeoutError" || err.name === "AbortError" ||
    ["ECONNRESET", "ECONNABORTED", "ETIMEDOUT", "EAI_AGAIN", "ENOTFOUND",
      "ECONNREFUSED", "ERR_NETWORK", "UND_ERR_CONNECT_TIMEOUT"].includes(String(err.code)) ||
    (err.cause !== undefined && err.cause !== error && isRetryable(err.cause));
}

/** Retry an idempotent read with bounded exponential backoff and full jitter. */
export async function retryRpc<T>(
  urls: readonly string[],
  read: (url: string) => Promise<T>,
  wait = sleep,
): Promise<T> {
  if (!urls.length) throw new Error("Configure at least one Stellar RPC URL");
  const attempts = Math.max(3, urls.length);
  for (let attempt = 0; ; attempt++) {
    try {
      return await read(urls[attempt % urls.length]);
    } catch (error) {
      if (!isRetryable(error) || attempt + 1 === attempts) throw error;
      await wait(backoff(attempt));
    }
  }
}

interface StellarReadNetwork {
  network: string;
  rpcUrl?: string;
  networkPassphrase?: string;
}

/** Retry only Stellar CLI calls forced into simulation mode. */
export function simulateWithStellar(
  config: StellarReadNetwork,
  args: string[],
  fn: string,
  values: string[] = [],
): string {
  const knownNetworks: Readonly<Record<string, string>> = {
    testnet: Networks.TESTNET, mainnet: Networks.PUBLIC, public: Networks.PUBLIC,
    pubnet: Networks.PUBLIC, futurenet: Networks.FUTURENET,
  };
  const passphrase = config.networkPassphrase ?? knownNetworks[config.network.toLowerCase()];
  const urls = rpcUrls(config.rpcUrl);
  // An alias may specify a custom passphrase or RPC headers in the CLI config.
  // Preserve that configuration unless an endpoint and passphrase are known.
  const endpoints = passphrase && urls.length ? urls : [config.rpcUrl];
  const attempts = Math.max(3, endpoints.length);
  for (let attempt = 0; ; attempt++) {
    const url = endpoints[attempt % endpoints.length];
    const network = url
      ? ["--rpc-url", url, ...(passphrase ? ["--network-passphrase", passphrase] : [])]
      : ["--network", config.network];
    try {
      return execFileSync("stellar", [...args, ...network, "--send=no", "--", fn, ...values], {
        encoding: "utf8", timeout: 15_000,
      }).trim();
    } catch (error) {
      const stderr = (error as { stderr?: string }).stderr ?? "";
      const transient = isRetryable(error) ||
        /(?:\b(?:408|429|50[0-9]|51[0-9])\b.*(?:http|error)|(?:http|status|error).*\b(?:408|429|50[0-9]|51[0-9])\b|timed out|connection (?:reset|refused))/i.test(stderr);
      if (!transient || attempt + 1 === attempts) throw error;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, backoff(attempt));
    }
  }
}

export class TransactionStatusUnknown extends Error {
  constructor(readonly hash: string, cause?: unknown) {
    super(`Transaction ${hash}: submitted, status unknown. Check this hash before attempting another write.`, { cause });
    this.name = "TransactionStatusUnknown";
  }
}

type SignedTransaction = Transaction | FeeBumpTransaction;

/** Send exactly once. Always poll the signed envelope's hash after ambiguous replies. */
export async function submitAndConfirm(
  tx: SignedTransaction,
  send: (tx: SignedTransaction) => Promise<Pick<rpc.Api.SendTransactionResponse, "status">>,
  poll: (hash: string) => Promise<rpc.Api.GetTransactionResponse>,
  options: { polls?: number; wait?: (ms: number) => Promise<void> } = {},
): Promise<rpc.Api.GetSuccessfulTransactionResponse> {
  const hash = tx.hash().toString("hex");
  let submission: Awaited<ReturnType<typeof send>> | undefined;
  let cause: unknown;
  try {
    submission = await send(tx);
  } catch (error) {
    cause = error;
  }
  if (submission?.status === "ERROR") throw new Error(`Transaction ${hash}: failed (submission rejected)`);

  for (let attempt = 0; attempt < (options.polls ?? 20); attempt++) {
    if (attempt) await (options.wait ?? sleep)(1_500);
    let result: rpc.Api.GetTransactionResponse;
    try {
      result = await poll(hash);
    } catch (error) {
      cause = error;
      if (!isRetryable(error)) break;
      continue;
    }
    if (result.status === "SUCCESS") return result;
    if (result.status === "FAILED") throw new Error(`Transaction ${hash}: failed in ledger ${result.ledger}`);
  }
  throw new TransactionStatusUnknown(hash, cause);
}

export class RpcClient {
  private readonly urls: string[];
  private readonly servers = new Map<string, rpc.Server>();

  constructor(primary?: string) {
    this.urls = rpcUrls(primary);
    if (!this.urls.length) throw new Error("Configure RPC_URL or RPC_URLS");
  }

  private server(url: string): rpc.Server {
    let server = this.servers.get(url);
    if (!server) {
      const local = ["localhost", "127.0.0.1", "[::1]"].includes(new URL(url).hostname);
      server = new rpc.Server(url, { timeout: 10_000, allowHttp: local });
      this.servers.set(url, server);
    }
    return server;
  }

  read<T>(operation: (server: rpc.Server) => Promise<T>): Promise<T> {
    return retryRpc(this.urls, (url) => operation(this.server(url)));
  }

  getAccount = (...args: Parameters<rpc.Server["getAccount"]>) => this.read((server) => server.getAccount(...args));
  getContractData = (...args: Parameters<rpc.Server["getContractData"]>) =>
    this.read((server) => server.getContractData(...args));
  getLatestLedger = () => this.read((server) => server.getLatestLedger());
  simulateTransaction = (...args: Parameters<rpc.Server["simulateTransaction"]>) =>
    this.read((server) => server.simulateTransaction(...args));
  prepareTransaction = (...args: Parameters<rpc.Server["prepareTransaction"]>) =>
    this.read((server) => server.prepareTransaction(...args));
  getEvents = (...args: Parameters<rpc.Server["getEvents"]>) => this.read((server) => server.getEvents(...args));

  submit(tx: SignedTransaction) {
    return submitAndConfirm(tx,
      (transaction) => this.server(this.urls[0]).sendTransaction(transaction),
      (hash) => this.read((server) => server.getTransaction(hash)));
  }
}
