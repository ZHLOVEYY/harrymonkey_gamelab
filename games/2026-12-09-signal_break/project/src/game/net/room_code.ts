import type { Region } from "../config.ts";

/**
 * Room codes: region letter + 5 characters (the signaling server's protocol). The letters
 * 0 1 I L O are left out of the alphabet (easy to misread when read out or typed on a phone).
 */
export const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
export const REGIONS: Region[] = ["C", "U", "L"];

/** Upper-case, strip spaces and dashes. */
export function normalizeCode(raw: string): string {
  return raw.toUpperCase().replace(/[\s-]/g, "");
}

/** The region of a code, or null when the code is malformed. */
export function parseCode(raw: string): { code: string; region: Region } | null {
  const code = normalizeCode(raw);
  if (code.length !== 6) return null;
  const region = code[0] as Region;
  if (!REGIONS.includes(region)) return null;
  for (const ch of code.slice(1)) if (!ALPHABET.includes(ch)) return null;
  return { code, region };
}

/** Shown as "C7K-Q2M" for reading aloud; parseCode accepts both forms. */
export function formatCode(code: string): string {
  return `${code.slice(0, 3)}-${code.slice(3)}`;
}

/** The page URL with ?net&autojoin=<code> (other flags kept, e.g. a test preset): a friend who
 * opens it lands in the room without typing the code. */
export function inviteLink(code: string, href = location.href): string {
  const url = new URL(href);
  for (const k of ["autohost", "autojoin", "net"]) url.searchParams.delete(k);
  // flags without a value stay bare (?level=yard&god, not god=)
  const rest = url.searchParams.toString().replace(/=(&|$)/g, "$1");
  url.search = `?${rest ? `${rest}&` : ""}net&autojoin=${code}`;
  return url.toString();
}
