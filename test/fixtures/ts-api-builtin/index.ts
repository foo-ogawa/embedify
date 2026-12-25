/** A validator whose name is also a built-in type. */
export function string(value: unknown): string {
  return String(value);
}

/** Options of the validator; `name` is the built-in `string`, not the function above. */
export interface Options {
  name: string;
}

/** Refers to the function above with `typeof`. */
export interface Holder {
  validate: typeof string;
}
