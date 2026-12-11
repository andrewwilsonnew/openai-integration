/** A command-line count such as --repeats: a positive integer, or an error naming the flag. */
export function positiveInt(flag: string, value: string): number {
  const n = Number(value);
  if (value.trim() === "" || !Number.isInteger(n) || n < 1) throw new Error(`--${flag} must be a positive integer, got "${value}"`);
  return n;
}
