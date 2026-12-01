/** Quote CSV cells and keep untrusted text from becoming spreadsheet formulas. */
export function csvCell(value: unknown): string {
  const text =
    value == null
      ? ''
      : Array.isArray(value)
        ? value.join('; ')
        : value instanceof Date
          ? Number.isNaN(value.getTime())
            ? ''
            : value.toISOString()
          : typeof value === 'object'
            ? String(
                (value as { name?: unknown }).name ||
                  (value as { _id?: unknown })._id ||
                  JSON.stringify(value),
              )
            : String(value);

  // Protect text after whitespace, control characters, BOMs and other invisible
  // formatting characters. Numbers are trusted typed values, so -42 stays numeric.
  const formulaText =
    typeof value !== 'number' &&
    (/^[\s\p{Cc}\p{Cf}]*[=+\-@＝＋－＠]/u.test(text) ||
      /^[\p{Cc}\p{Cf}]/u.test(text));
  const safe = formulaText ? `'${text}` : text;
  return `"${safe.replace(/"/g, '""')}"`;
}
