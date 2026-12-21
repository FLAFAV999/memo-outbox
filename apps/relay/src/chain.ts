/** Real ChainPort: Soroban RPC for the contract, Horizon for Classic payments. */
import {
  Account,
  Address,
  Asset,
  Contract,
  Horizon,
  Keypair,
  Operation,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  scValToNative,
  type xdr,
} from "@stellar/stellar-sdk";
import { decodeTokenInfo, decodeWithdrawal } from "./decode.js";
import type { ChainPort, ClassicPaymentRequest, LookupOutcome, SignedClassicTx, SubmitOutcome } from "./relayer.js";
import type { TokenInfo, Withdrawal } from "./types.js";

export interface StellarChainOptions {
  rpcUrl: string;
  horizonUrl: string;
  networkPassphrase: string;
  contractId: string;
  keypair: Keypair;
  /** Multiplier on Horizon's fetchBaseFee, to get included under surge pricing. */
  feeMultiplier: number;
  /** Hard cap on the per-operation inclusion fee, in stroops. */
  maxFeeStroops: number;
  classicTimeoutSec: number;
}

const ERR_WITHDRAWAL_NOT_FOUND = /Error\(Contract, #9\)/;

export class StellarChain implements ChainPort {
  readonly rpc: rpc.Server;
  readonly horizon: Horizon.Server;
  private readonly contract: Contract;

  constructor(private readonly o: StellarChainOptions) {
    const allowHttp = o.rpcUrl.startsWith("http://") || o.horizonUrl.startsWith("http://");
    this.rpc = new rpc.Server(o.rpcUrl, { allowHttp });
    this.horizon = new Horizon.Server(o.horizonUrl, { allowHttp });
    this.contract = new Contract(o.contractId);
  }

  get publicKey() {
    return this.o.keypair.publicKey();
  }

  nowSeconds() {
    return Math.floor(Date.now() / 1000);
  }

  async latestLedger(): Promise<number> {
    return (await this.rpc.getLatestLedger()).sequence;
  }

  /** Read-only call through simulation (no fee, no signature). */
  private async read(method: string, ...args: xdr.ScVal[]): Promise<unknown> {
    const tx = new TransactionBuilder(new Account(this.publicKey, "0"), {
      fee: "100",
      networkPassphrase: this.o.networkPassphrase,
    })
      .addOperation(this.contract.call(method, ...args))
      .setTimeout(30)
      .build();
    const sim = await this.rpc.simulateTransaction(tx);
    if (rpc.Api.isSimulationError(sim)) throw new Error(`simulate ${method}: ${sim.error}`);
    if (!sim.result) throw new Error(`simulate ${method}: no result`);
    return scValToNative(sim.result.retval);
  }

  async getWithdrawal(id: bigint): Promise<Withdrawal | null> {
    try {
      return decodeWithdrawal(await this.read("get_withdrawal", nativeToScVal(id, { type: "u64" })));
    } catch (e) {
      if (ERR_WITHDRAWAL_NOT_FOUND.test(String((e as Error).message))) return null;
      throw e;
    }
  }

  async getContractConfig(): Promise<{ admin: string; relayer: string; minDeadlineLedgers: number; maxDeadlineLedgers: number; paused: boolean }> {
    const c = (await this.read("get_config")) as Record<string, unknown>;
    return {
      admin: String(c.admin),
      relayer: String(c.relayer),
      minDeadlineLedgers: Number(c.min_deadline_ledgers),
      maxDeadlineLedgers: Number(c.max_deadline_ledgers),
      paused: Boolean(c.paused),
    };
  }

  async getTokenInfo(token: string): Promise<TokenInfo | null> {
    return decodeTokenInfo(await this.read("get_token_info", new Address(token).toScVal()));
  }

  /** Dynamic inclusion fee: Horizon base fee x multiplier, capped. */
  async inclusionFee(): Promise<string> {
    const base = await this.horizon.fetchBaseFee();
    const fee = Math.min(Math.max(Math.ceil(base * this.o.feeMultiplier), base, 100), this.o.maxFeeStroops);
    return String(fee);
  }

  async buildClassicPayment(req: ClassicPaymentRequest): Promise<SignedClassicTx> {
    const [account, fee] = await Promise.all([this.horizon.loadAccount(this.publicKey), this.inclusionFee()]);
    const asset = req.asset.assetIssuer === null ? Asset.native() : new Asset(req.asset.assetCode, req.asset.assetIssuer);
    const tx = new TransactionBuilder(account, { fee, networkPassphrase: this.o.networkPassphrase })
      .addOperation(Operation.payment({ destination: req.destination, asset, amount: req.amount }))
      .addMemo(req.memo)
      .setTimeout(this.o.classicTimeoutSec)
      .build();
    tx.sign(this.o.keypair);
    return { hash: Buffer.from(tx.hash()).toString("hex"), xdr: tx.toXDR(), maxTime: Number(tx.timeBounds?.maxTime ?? 0) };
  }

  async submitClassic(envelopeXdr: string): Promise<SubmitOutcome> {
    const tx = TransactionBuilder.fromXDR(envelopeXdr, this.o.networkPassphrase);
    try {
      const res = await this.horizon.submitTransaction(tx);
      return res.successful ? { status: "success" } : { status: "failed", error: "unsuccessful" };
    } catch (e) {
      const resp = (e as { response?: { status?: number; data?: { extras?: { result_codes?: unknown } } } }).response;
      const codes = resp?.data?.extras?.result_codes;
      if (resp?.status === 400 && codes) return { status: "failed", error: JSON.stringify(codes) };
      // 504 / network errors: the tx may still land. Look it up later.
      return { status: "unknown", error: resp?.status ? `HTTP ${resp.status}` : (e as Error).message };
    }
  }

  async lookupClassic(hash: string): Promise<LookupOutcome> {
    try {
      const t = await this.horizon.transactions().transaction(hash).call();
      return t.successful ? "success" : "failed";
    } catch (e) {
      if ((e as { response?: { status?: number } }).response?.status === 404) return "not_found";
      throw e;
    }
  }

  async markFulfilled(id: bigint, classicTxHash: string): Promise<string> {
    const [account, fee] = await Promise.all([this.rpc.getAccount(this.publicKey), this.inclusionFee()]);
    const tx = new TransactionBuilder(account, { fee, networkPassphrase: this.o.networkPassphrase })
      .addOperation(
        this.contract.call("mark_fulfilled", nativeToScVal(id, { type: "u64" }), nativeToScVal(Buffer.from(classicTxHash, "hex"))),
      )
      .setTimeout(60)
      .build();
    const prepared = await this.rpc.prepareTransaction(tx);
    prepared.sign(this.o.keypair);
    const sent = await this.rpc.sendTransaction(prepared);
    if (sent.status === "ERROR" || sent.status === "TRY_AGAIN_LATER") {
      throw new Error(`mark_fulfilled send ${sent.status}`);
    }
    const final = await this.rpc.pollTransaction(sent.hash, { attempts: 30, sleepStrategy: () => 1000 });
    if (final.status !== rpc.Api.GetTransactionStatus.SUCCESS) {
      throw new Error(`mark_fulfilled ${final.status} (${sent.hash})`);
    }
    return sent.hash;
  }
}
