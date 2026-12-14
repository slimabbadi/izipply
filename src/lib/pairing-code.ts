// The shape of a one-time pairing code. The server makes codes and the extension reads what a person types, so both
// use this one file and can't drift apart. It holds no secret and imports nothing.

/** No 0, O, 1, I or L: a code read off one screen and typed on another can't be misread. 31 symbols. */
export const CODE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
export const CODE_LENGTH = 8;

/** Shown as ABCD-EFGH; the hyphen is for the eye and is ignored when the code is read back. */
export const formatCode = (code: string) => `${code.slice(0, 4)}-${code.slice(4)}`;

/** The code as typed (any case, spaces and hyphens allowed) or undefined when it can't be one of ours. */
export function normalizeCode(input: string): string | undefined {
  const code = input.replace(/[\s-]/g, '').toUpperCase();
  return code.length === CODE_LENGTH && [...code].every((char) => CODE_ALPHABET.includes(char)) ? code : undefined;
}
