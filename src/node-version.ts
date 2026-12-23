const MIN_NODE = 20;

/** Returns null if ckeep can run on this Node version, otherwise a one-line explanation. */
export function nodeError(version: string): string | null {
  if (Number.parseInt(version, 10) >= MIN_NODE) return null;
  return `ckeep: нужен Node ${MIN_NODE} или новее, сейчас ${version} / Node ${MIN_NODE}+ required, found ${version}`;
}
