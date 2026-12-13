/** Tiny passcode gate for the deployed site (single user). */
export const AUTH_COOKIE = "ma_pass";

export async function passHash(passcode: string): Promise<string> {
  const data = new TextEncoder().encode(`musicAlgo:${passcode}`);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
