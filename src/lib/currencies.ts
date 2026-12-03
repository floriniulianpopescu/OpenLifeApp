/** Currencies offered in pickers (all published by BNR, so conversion works). RON first. */
export const CURRENCIES = [
  "RON", "EUR", "USD", "GBP", "CHF", "HUF", "MDL", "PLN", "CZK", "BGN", "SEK", "DKK", "NOK", "JPY", "CAD", "AUD", "TRY",
].map((c) => ({ value: c, label: c }));
