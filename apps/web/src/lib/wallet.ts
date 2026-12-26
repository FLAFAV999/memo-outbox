/**
 * Optional Freighter wallet mode (lazy-loaded). The connected G... account is
 * the sender: it signs create_withdrawal as the tx source, so no separate
 * auth entry is needed. Browser-safe: no Buffer usage.
 */
import { NETWORK_PASSPHRASE, SOROBAN_RPC_URL, IDS, DEADLINE_OFFSET } from "../config";
import type { MemoUiKind } from "./format";

export async function freighterAvailable(): Promise<boolean> {
  try {
    const f = await import("@stellar/freighter-api");
    const r = await f.isConnected();
    return Boolean(r.isConnected) && !r.error;
  } catch {
    return false;
  }
}

export async function connectFreighter(): Promise<string> {
  const f = await import("@stellar/freighter-api");
  const access = await f.requestAccess();
  if (access.error || !access.address) throw new Error(access.error?.message ?? "Wallet access was not granted");
  const net = await f.getNetworkDetails();
  if (net.networkPassphrase !== NETWORK_PASSPHRASE) throw new Error("Switch Freighter to Testnet to use wallet mode");
  return access.address;
}

const hexToBytes = (hex: string) => Uint8Array.from(hex.match(/../g)!.map((b) => parseInt(b, 16)));

export async function walletCreateWithdrawal(p: {
  address: string;
  dest: string;
  memoKind: Exclude<MemoUiKind, "none">;
  memoValue: string;
  amountStroops: bigint;
  /** Token SAC to escrow; defaults to the XLM SAC. */
  token?: string;
}): Promise<{ withdrawalId: string; txHash: string }> {
  const [sdk, f] = await Promise.all([import("@stellar/stellar-sdk"), import("@stellar/freighter-api")]);
  const { rpc, Address, Contract, TransactionBuilder, nativeToScVal, scValToNative, xdr } = sdk;
  const server = new rpc.Server(SOROBAN_RPC_URL);

  const tag = (t: string, v: InstanceType<typeof xdr.ScVal> | ReturnType<typeof nativeToScVal>) =>
    xdr.ScVal.scvVec([xdr.ScVal.scvSymbol(t), v as ReturnType<typeof nativeToScVal>]);
  const memo =
    p.memoKind === "text" ? tag("Text", nativeToScVal(p.memoValue, { type: "string" }))
    : p.memoKind === "id" ? tag("Id", nativeToScVal(BigInt(p.memoValue.trim()), { type: "u64" }))
    : tag(p.memoKind === "hash" ? "Hash" : "Return", nativeToScVal(hexToBytes(p.memoValue.trim().replace(/^0x/i, ""))));

  const latest = (await server.getLatestLedger()).sequence;
  const account = await server.getAccount(p.address);
  const tx = new TransactionBuilder(account, { fee: "1000", networkPassphrase: NETWORK_PASSPHRASE })
    .addOperation(
      new Contract(IDS.memoOutbox).call(
        "create_withdrawal",
        new Address(p.address).toScVal(),
        new Address(p.token ?? IDS.xlmSac).toScVal(),
        nativeToScVal(p.amountStroops, { type: "i128" }),
        nativeToScVal(p.dest, { type: "string" }),
        memo,
        nativeToScVal(latest + DEADLINE_OFFSET, { type: "u32" }),
      ),
    )
    .setTimeout(120)
    .build();
  const prepared = await server.prepareTransaction(tx);
  const signed = await f.signTransaction(prepared.toXDR(), { networkPassphrase: NETWORK_PASSPHRASE, address: p.address });
  if (signed.error || !signed.signedTxXdr) throw new Error(signed.error?.message ?? "Signing was rejected");
  const sent = await server.sendTransaction(TransactionBuilder.fromXDR(signed.signedTxXdr, NETWORK_PASSPHRASE));
  if (sent.status === "ERROR" || sent.status === "TRY_AGAIN_LATER") throw new Error(`Submit failed: ${sent.status}`);
  const final = await server.pollTransaction(sent.hash, { attempts: 30, sleepStrategy: () => 1000 });
  if (final.status !== rpc.Api.GetTransactionStatus.SUCCESS) throw new Error(`Transaction ${final.status}`);
  const id = final.returnValue ? scValToNative(final.returnValue) : null;
  return { withdrawalId: String(id), txHash: sent.hash };
}
