/**
 * Submits `create_withdrawal` to MemoOutbox on behalf of a demo sender.
 *
 * Smart account (C...) flow:
 *   1. simulate (recording mode) -> the host returns the auth entry the
 *      C... account must sign (create_withdrawal + nested SAC transfer)
 *   2. sign that entry's payload with the account's ed25519 owner key; the
 *      raw 64-byte signature is what demo_smart_account.__check_auth expects
 *   3. re-simulate with the signed entry (adds __check_auth to the footprint),
 *      sign the envelope with the fee payer (a G... account) and submit
 *
 * Classic fallback (G... sender): the fee payer is also the sender, so
 * source-account auth applies and no separate auth signature is needed.
 */
import {
  Address,
  Keypair,
  Operation,
  TransactionBuilder,
  authorizeEntry,
  nativeToScVal,
  rpc,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";
import type { OnChainMemo } from "./types.js";

export type SenderKind = "smart_account_C" | "classic_G";

export interface CreateWithdrawalRequest {
  dest: string;
  memo: OnChainMemo;
  amount: bigint; // stroops
  deadlineLedger: number;
  /** Token SAC to escrow. Defaults to the submitter's `tokenId`. Must be registered in MemoOutbox. */
  token?: string;
}

export interface CreateWithdrawalResult {
  withdrawalId: bigint;
  txHash: string;
}

export interface WithdrawalSubmitterPort {
  readonly senderAddress: string;
  readonly senderKind: SenderKind;
  latestLedger(): Promise<number>;
  create(req: CreateWithdrawalRequest): Promise<CreateWithdrawalResult>;
}

export interface SubmitterOptions {
  rpc: rpc.Server;
  networkPassphrase: string;
  contractId: string;
  tokenId: string;
  /** Pays fees (and is the sender in classic_G mode). */
  feePayer: Keypair;
  /** When set, the C... account is the sender and `owner` signs its auth. */
  smartAccount?: { id: string; owner: Keypair };
  fee?: string;
}

export function memoToScVal(memo: OnChainMemo): xdr.ScVal {
  const tag = (t: string, v: xdr.ScVal) => xdr.ScVal.scvVec([xdr.ScVal.scvSymbol(t), v]);
  switch (memo.kind) {
    case "Text":
      return tag("Text", nativeToScVal(memo.value, { type: "string" }));
    case "Id":
      return tag("Id", nativeToScVal(memo.value, { type: "u64" }));
    case "Hash":
      return tag("Hash", nativeToScVal(Buffer.from(memo.value)));
    case "Return":
      return tag("Return", nativeToScVal(Buffer.from(memo.value)));
    case "None":
      return xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("None")]);
  }
}

export class WithdrawalSubmitter implements WithdrawalSubmitterPort {
  constructor(private readonly o: SubmitterOptions) {}

  get senderAddress(): string {
    return this.o.smartAccount?.id ?? this.o.feePayer.publicKey();
  }

  get senderKind(): SenderKind {
    return this.o.smartAccount ? "smart_account_C" : "classic_G";
  }

  async latestLedger(): Promise<number> {
    return (await this.o.rpc.getLatestLedger()).sequence;
  }

  private args(req: CreateWithdrawalRequest): xdr.ScVal[] {
    return [
      new Address(this.senderAddress).toScVal(),
      new Address(req.token ?? this.o.tokenId).toScVal(),
      nativeToScVal(req.amount, { type: "i128" }),
      nativeToScVal(req.dest, { type: "string" }),
      memoToScVal(req.memo),
      nativeToScVal(req.deadlineLedger, { type: "u32" }),
    ];
  }

  private async build(args: xdr.ScVal[], auth?: xdr.SorobanAuthorizationEntry[]) {
    const account = await this.o.rpc.getAccount(this.o.feePayer.publicKey());
    return new TransactionBuilder(account, { fee: this.o.fee ?? "1000", networkPassphrase: this.o.networkPassphrase })
      .addOperation(
        Operation.invokeContractFunction({
          contract: this.o.contractId,
          function: "create_withdrawal",
          args,
          ...(auth ? { auth } : {}),
        }),
      )
      .setTimeout(60)
      .build();
  }

  async create(req: CreateWithdrawalRequest): Promise<CreateWithdrawalResult> {
    const args = this.args(req);
    let tx = await this.build(args);

    if (this.o.smartAccount) {
      const sim = await this.o.rpc.simulateTransaction(tx);
      if (rpc.Api.isSimulationError(sim)) throw new Error(`simulate create_withdrawal: ${sim.error}`);
      const entries = sim.result?.auth ?? [];
      if (entries.length === 0) throw new Error("simulation returned no auth entries for the smart account");
      const validUntil = (await this.latestLedger()) + 100;
      const { owner, id } = this.o.smartAccount;
      const signed = await Promise.all(
        entries.map((e) =>
          authorizeEntry(
            e,
            async (_preimage, payload) => ({ signatureScVal: nativeToScVal(Buffer.from(owner.sign(Buffer.from(payload)))) }),
            validUntil,
            this.o.networkPassphrase,
            id,
          ),
        ),
      );
      tx = await this.build(args, signed);
    }

    const prepared = await this.o.rpc.prepareTransaction(tx);
    prepared.sign(this.o.feePayer);
    const sent = await this.o.rpc.sendTransaction(prepared);
    if (sent.status === "ERROR" || sent.status === "TRY_AGAIN_LATER") throw new Error(`create_withdrawal send ${sent.status}`);
    const final = await this.o.rpc.pollTransaction(sent.hash, { attempts: 30, sleepStrategy: () => 1000 });
    if (final.status !== rpc.Api.GetTransactionStatus.SUCCESS) throw new Error(`create_withdrawal ${final.status} (${sent.hash})`);
    const ret = final.returnValue ? scValToNative(final.returnValue) : null;
    if (typeof ret !== "bigint") throw new Error("create_withdrawal returned no id");
    return { withdrawalId: ret, txHash: sent.hash };
  }
}
