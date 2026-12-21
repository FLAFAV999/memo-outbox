export function expertBase(networkPassphrase: string): string {
  return networkPassphrase.startsWith("Public Global")
    ? "https://stellar.expert/explorer/public"
    : "https://stellar.expert/explorer/testnet";
}

export const txLink = (base: string, hash: string | null | undefined) => (hash ? `${base}/tx/${hash}` : null);
export const contractLink = (base: string, id: string) => `${base}/contract/${id}`;
export const accountLink = (base: string, g: string) => `${base}/account/${g}`;
