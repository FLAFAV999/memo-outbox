/**
 * Public, verified Testnet facts (from phase2.md / phase3.md). No secrets.
 * The relay can override contract IDs at runtime via GET /demo/config.
 */
export const RELAY_URL = (import.meta.env.VITE_RELAY_URL || "http://localhost:3001").replace(/\/+$/, "");
export const HORIZON_URL = "https://horizon-testnet.stellar.org";
export const SOROBAN_RPC_URL = "https://soroban-testnet.stellar.org";
export const NETWORK_PASSPHRASE = "Test SDF Network ; September 2015";
export const EXPERT = "https://stellar.expert/explorer/testnet";

export const IDS = {
  memoOutbox: "CDH3SMZRIUPR47BKLOIAMC65YYSMP72QH2AADE3MHB457XUQL4XUCLD3",
  xlmSac: "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC",
  /** SAC of Circle's Testnet USDC (issuer `usdcIssuer`). Registered in memo_outbox. */
  usdcSac: "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA",
  usdcIssuer: "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5",
  demoSmartAccount: "CCZRZDPEUNMEVYSZMLG2EKGSTMM5H6UAVZQY56IYPU2TEFWMFXVB53MP",
  admin: "GBC6TH57TUHUGLD4YTSWLWCJZVS7EE56JAULZGQW2PYYK5G72ACN2K7S",
  relayer: "GBBH425UYSWRHNFVZCYPXSERFNHFNRFCOOGJQPHJEVNOLE3VA4Z2HJTA",
  sender: "GCKDCBUUOEJ7IA4W3QMQ4BFHXWPEDFOKQTMHR2JTQ4UJ7V7PYVAW5LDD",
  cexDest: "GBVJDPXBQUENIO6AMPWB25T4LNSAPVFGHUKN2KITMRIUHMDPKAZ6BXHX",
} as const;

/** Deadline margin: min_deadline_ledgers (12) + 3 ledgers of drift; demo uses +60. */
export const DEADLINE_OFFSET = 60;

export const expertTx = (h: string) => `${EXPERT}/tx/${h}`;
export const expertContract = (c: string) => `${EXPERT}/contract/${c}`;
export const expertAccount = (g: string) => `${EXPERT}/account/${g}`;

/** Flow labels, shown as colored pills in the Proofs tab. */
export type ProofFlow = "Deploy" | "Happy G…" | "Refund" | "Smart Acct C…" | "Demo Trigger" | "USDC C…";

export interface ProofTx {
  label: string;
  hash: string;
  group: ProofFlow;
}

/** Every hash below was verified successful on Horizon. */
export const PROOF_TXS: ProofTx[] = [
  { group: "Deploy", label: "Upload memo_outbox WASM", hash: "21f99c18e1d8b6d1dad3a18770bce95e85aa5051a26848d1c7e01a44017f8685" },
  { group: "Deploy", label: "Create memo_outbox contract", hash: "ef77b02d5fb4e73ea08857d88140e6c862aa1e34a6691935d21548f884e3d285" },
  { group: "Deploy", label: "init", hash: "eb6d3f08d29a4dfc5abd38bf1d07110a6d9d983b1d25462b6d4783147fb9c41f" },
  { group: "Deploy", label: "register_token (XLM SAC)", hash: "9beeddc1307ae13f51e6f000545e3c14ee326b561cafc8298cc92281df016452" },
  { group: "Deploy", label: "SEP-29 manageData on memo-cex-dest", hash: "b48901730363086b39892badb251b4b0bc405ac7d30801b4d07ca8385ebb67bd" },
  { group: "Deploy", label: "Upload demo_smart_account WASM", hash: "4f8f147898a34a45da00f5fa81d1416181ff52a5bfc3bde4a3e5137e1bf30cbe" },
  { group: "Deploy", label: "Deploy demo_smart_account (create)", hash: "64cba60921a04e6107c51ebfeacd2383c564f74f8c34be68cf801735716df1fc" },
  { group: "Deploy", label: "Fund smart account 20 XLM", hash: "cb1e961c987ee6d56fdbfe916a05c57661a90d00c6063a438d0cefef7c345aa2" },
  { group: "Happy G…", label: "#1 create_withdrawal (5 XLM, Memo ID)", hash: "44d3863db5860191a9948ed409e7c14a3c4d6e50e1eaa2655ec2ec429f03db40" },
  { group: "Happy G…", label: "#1 Classic payment, memo 987654321012345", hash: "37308cdb1c74f8fbd47b2ff36a993becb277aa272eb2283f47ab77f4542802b5" },
  { group: "Happy G…", label: "#1 mark_fulfilled", hash: "92057b8151b287edf0bdecd2f35e7ca8c05fba4fd7d20dd75b317e147ea735cf" },
  { group: "Refund", label: "#2 create_withdrawal (1 XLM)", hash: "92392d975586b569382dd6a93d376c69ab11f025c36c2b4ccf92f87285178a24" },
  { group: "Refund", label: "#2 refund by 3rd party (memo-admin)", hash: "d3a33081f278172f6bbd64b0183c003b44362779059ed241f93562fd3ac2b30d" },
  { group: "Smart Acct C…", label: "#3 create_withdrawal from C… (2 XLM)", hash: "431e760b2c2595154d93ee34eb7763ee29fefaea3f14cafef088ed246afec8f9" },
  { group: "Smart Acct C…", label: "#3 Classic payment, memo \"smart-acct-demo\"", hash: "686fc9a8d6077ec9e55cfe2c92ee1b254ffac535d06da74ab520f99bf382c4df" },
  { group: "Smart Acct C…", label: "#3 mark_fulfilled", hash: "2aebdc98125abd792251f2c495cb468301355501f7a30174be466848149f0ee7" },
  { group: "Demo Trigger", label: "#4 POST /demo/withdraw → create from C… (1 XLM)", hash: "f1aee31d0b9dce0e2f439721efee6d41296bc480d2fca9ed759238e8eb96b1b3" },
  { group: "Demo Trigger", label: "#4 Classic payment, memo 424242", hash: "5f11a9443553b2b322e1058087c39a1ead6d33c5c01c436f35b8b87dc4ab9ee0" },
  { group: "Demo Trigger", label: "#4 mark_fulfilled", hash: "e09aec748d3727eeff726f380447907c661f2b9de4358e2f4c6bd24f6f9ea2dc" },
  { group: "USDC C…", label: "register_token (Testnet USDC SAC)", hash: "85a5f3a793205ee4be49acb2b8e49c390e26cc3ba5269393060f5bfdb94fe835" },
  { group: "USDC C…", label: "Fund smart account 3 USDC (SAC transfer)", hash: "af200920893da81394ca99b46ced2c0125a697080637b3b77855f0aebd530a74" },
  { group: "USDC C…", label: "#5 create_withdrawal from C… (1 USDC)", hash: "885fdb58c173e44f1db76cb2f8666db4b26b6b477d015f0ca5696b466f1f7e41" },
  { group: "USDC C…", label: "#5 Classic USDC payment, memo \"usdc-demo\"", hash: "98bffb9aecedaa13796ac35dce11f5b5b6672a0caceef96e7b399f4108abcb6d" },
  { group: "USDC C…", label: "#5 mark_fulfilled", hash: "b8bd73e07c642d85abcc4ed3ef17ece62b16a47fac266067f4465ade7a79b4ed" },
  { group: "USDC C…", label: "#6 POST /demo/withdraw (asset USDC) → create from C… (1 USDC)", hash: "08ca92401123c43fe082ec377d365471f74ac180f711cc22e8872883e9d077e4" },
  { group: "USDC C…", label: "#6 Classic USDC payment, memo 555555", hash: "f14470fa4eb0d58a0779566fb0d0fac68f25a10d3d15b2258a009b04d90c62c1" },
  { group: "USDC C…", label: "#6 mark_fulfilled", hash: "a5e2b5fcd950ac554efeb001ca784a8dfb634dcdba1cd12f079f483515a7a456" },
];

/** DEMO-ONLY placeholder issuers, derived from sha256("memo-outbox:demo:<name>"); owned by nobody. */
export const DEMO_ISSUERS = {
  fakeU5dc: "GAM7LGNZY2KESMR3GETDKZLD65IMQ244MUWVFZLRPNWPAOOOTACEWPBW",
  fakeUsdt0: "GDWLGYLCLXCR7TP3MKRJOPNAEMBC2WZ7UUBDJVZ2NQC4L25QAPCZSGJ3",
  skxSpam: "GBR4NQATTNMMPBXFWSJJ3KX4S73KDEYBAOF3XZ5LUAWMDVY5ILGP4B6S",
  dusdcSpam: "GAGF5RFAQKHD7DGHVKFDEQEL2ZPTRCQW2MU7G6KYDG6RIVXMEKUANU45",
} as const;

export const CIRCLE = {
  usdcMainnet: "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN",
  eurcMainnet: "GDHU6WRG4IEQXM5NZ4BMPKOXHW76MZM4Y2IEMFDVXBSDP6SJY4ITNPP2",
} as const;
