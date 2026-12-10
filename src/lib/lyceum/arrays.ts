/**
 * Array helpers safe for any length. `Math.max(...values)` and
 * `target.push(...values)` pass every element as a call argument and
 * overflow the stack on large inputs (a 1,000-page PDF has hundreds of
 * thousands of text tokens).
 */
export function minOf(values: readonly number[]): number {
  let result = Number.POSITIVE_INFINITY;
  for (const value of values) if (value < result) result = value;
  return result;
}

export function maxOf(values: readonly number[]): number {
  let result = Number.NEGATIVE_INFINITY;
  for (const value of values) if (value > result) result = value;
  return result;
}

export function pushAll<T>(target: T[], values: Iterable<T>): T[] {
  for (const value of values) target.push(value);
  return target;
}
