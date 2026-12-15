import { countTokens as countO200kTokens, decode, encode } from "gpt-tokenizer/encoding/o200k_base";

/*
  The scoreboard's one token counter.

  This is a STAND-IN for Gemini's tokenizer, which is not available offline:
  o200k_base counts are not what Gemini bills, but the ratios between two
  prompts hold and the absolute numbers land within about 10%. Use the
  scoreboard to see whether a change made the prompt smaller, not to forecast
  an invoice.

  Every metric goes through this function so swapping the encoding later is a
  one-line change and every budget is re-baselined at once.
*/
export function countTokens(text: string): number {
  return text.length === 0 ? 0 : countO200kTokens(text);
}

/*
  The raw token ids, for the one analysis that has to know which characters a
  token covers (markup-breakdown.ts). Same encoding as countTokens.
*/
export function encodeTokens(text: string): number[] {
  return encode(text);
}

export function decodeTokens(tokens: readonly number[]): string {
  return decode(tokens);
}
