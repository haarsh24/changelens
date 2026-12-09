const PATTERNS: RegExp[] = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----.*$/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\bgh[pousr]_[A-Za-z0-9]{20,}\b/g,
  /\bgithub_pat_[A-Za-z0-9_]{20,}\b/g,
  /\bsk-[A-Za-z0-9_-]{16,}\b/g,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}\b/g,
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g,
];

const ASSIGNMENT =
  /((?:secret|token|passwd|password|api_?key|private_?key|credential)[A-Za-z0-9_]*["']?\s*[:=]\s*)(["'`])([^"'`]{6,})\2/gi;

const URL_CREDENTIALS = /(\b[a-z][a-z0-9+.-]*:\/\/[^\s/:@"']+:)([^\s/@"']+)@/gi;

/**
 * Redacts a whole file's lines, so that a snippet taken from the middle of a private key block
 * is still hidden. Always redact first, then slice.
 */
export function redactLines(lines: string[]): string[] {
  let inKey = false;
  return lines.map((line) => {
    if (/-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(line)) inKey = true;
    const hidden = inKey ? "[redacted]" : redactSecrets(line);
    if (/-----END [A-Z ]*PRIVATE KEY-----/.test(line)) inKey = false;
    return hidden;
  });
}

/** Hides anything that looks like a secret before a code line is shown or sent anywhere. */
export function redactSecrets(line: string): string {
  let out = line;
  for (const pattern of PATTERNS) out = out.replace(pattern, "[redacted]");
  out = out.replace(ASSIGNMENT, "$1$2[redacted]$2");
  out = out.replace(URL_CREDENTIALS, "$1[redacted]@");
  return out;
}
