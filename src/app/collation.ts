/**
 * Canadian French ordering: accents are ignored at first ("Élise" with the E's),
 * then compared from the end of the word as French dictionaries do (cote < côte < coté < côté).
 * Numbers inside text are compared by value ("Tome 2" before "Tome 10").
 */
export const collator = new Intl.Collator('fr-CA', { numeric: true });

/** Compares two values for sorting; empty values always go last. */
export function compareValues(a: string | number | undefined, b: string | number | undefined): number {
  const emptyA = a === undefined || a === '';
  const emptyB = b === undefined || b === '';
  if (emptyA || emptyB) return Number(emptyA) - Number(emptyB);
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  return collator.compare(String(a), String(b));
}
