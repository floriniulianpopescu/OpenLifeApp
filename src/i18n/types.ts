/** Same keys as the English dictionary (all strings); extra keys allowed for Romanian `_few` plurals. */
export type Messages<T> = { [K in keyof T]: T[K] extends string ? string : Messages<T[K]> } & Record<string, unknown>;
