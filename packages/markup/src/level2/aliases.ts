import { BLOCK_ID_PREFIXES, ROOT_BLOCK_ID, parseBlockId, type BlockId, type BlockType, type EmailDocument } from "@flock/email-sdk";

/*
  Short block ids for level 2 markup.

  A stored id (txt_e2at) costs about four tokens every time the view, an
  edit script or a tool result names it. The alias is the block type's
  letter plus three digits (t427), which o200k and Gemini both read as two
  tokens.

  WHY A HASH AND NOT A COUNTER. History from earlier turns still names the
  aliases the model saw then, so an alias must mean the same block on every
  request of a conversation. Numbering blocks in document order would
  renumber everything after an insertion. Instead the digits are a hash of
  the stored id alone, so a block keeps its alias whatever happens around it,
  with no state kept anywhere.

  Collisions: three digits give a thousand slots per block type. When two
  blocks of a type land on the same slot, both take more digits (four, then
  five, then six) until they differ, and if even that fails they are shown
  by their stored id. So an alias that would be ambiguous is never shown,
  and an alias the model remembers from earlier either still means its block
  or (only when a newly added block collided with it) no longer exists and
  fails with "no block has the id", never silently meaning another block.
  Stored ids are accepted everywhere an alias is.
*/

const TYPE_LETTERS: Readonly<Record<string, string>> = {
  section: "s",
  row: "r",
  column: "c",
  text: "t",
  button: "b",
  image: "i",
  divider: "d",
  link: "l",
  code: "k",
  spacer: "g",
};

const MIN_DIGITS = 3;
const MAX_DIGITS = 6;

/*
  FNV-1a, 32 bit: small, fast and well spread over short strings.
*/
function hashId(id: string): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < id.length; index += 1) {
    hash ^= id.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash;
}

function aliasWithDigits({ letter, id, digits }: { letter: string; id: string; digits: number }): string {
  return `${letter}${String(hashId(id) % 10 ** digits).padStart(digits, "0")}`;
}

/*
  The shape of an alias: what the translator treats as a reference to resolve.
*/
export const ALIAS_PATTERN = /^[srctbidlkg]\d{3,6}$/;

export interface IdAliases {
  aliasById: ReadonlyMap<BlockId, string>;
  idByAlias: ReadonlyMap<string, BlockId>;
}

export function buildIdAliases(doc: EmailDocument): IdAliases {
  const aliasById = new Map<BlockId, string>();
  const idByAlias = new Map<string, BlockId>();
  const blocksByLetter = new Map<string, BlockId[]>();
  for (const block of Object.values(doc)) {
    if (block.id === ROOT_BLOCK_ID) continue;
    const letter = TYPE_LETTERS[block.type];
    if (letter === undefined) continue;
    blocksByLetter.set(letter, [...(blocksByLetter.get(letter) ?? []), block.id]);
  }
  for (const [letter, ids] of blocksByLetter) {
    let pending = [...ids];
    for (let digits = MIN_DIGITS; digits <= MAX_DIGITS && pending.length > 0; digits += 1) {
      const counts = new Map<string, number>();
      for (const id of pending) {
        const alias = aliasWithDigits({ letter, id, digits });
        counts.set(alias, (counts.get(alias) ?? 0) + 1);
      }
      const stillColliding: BlockId[] = [];
      for (const id of pending) {
        const alias = aliasWithDigits({ letter, id, digits });
        /*
          A longer alias must not shadow a shorter one already given out,
          nor a stored id.
        */
        if (counts.get(alias) === 1 && !idByAlias.has(alias) && doc[alias] === undefined) {
          aliasById.set(id, alias);
          idByAlias.set(alias, id);
        } else {
          stillColliding.push(id);
        }
      }
      pending = stillColliding;
    }
  }
  return { aliasById, idByAlias };
}

/*
  The stored id a reference names: a stored id of the document as it is, a
  short id, or a short id the model glued to its level 1 prefix (sec_s607,
  which it writes when a tool declaration asks for the sec_xxxx shape).
  Undefined when it names no block.
*/
export function resolveAliasReference({
  aliases,
  ref,
  doc,
}: {
  aliases: IdAliases;
  ref: string;
  doc?: EmailDocument;
}): BlockId | undefined {
  if (doc?.[ref] !== undefined) return ref;
  const direct = aliases.idByAlias.get(ref);
  if (direct !== undefined) return direct;
  const prefixed = /^([a-z]{3})_([srctbidlkg]\d{3,6})$/.exec(ref);
  if (prefixed === null) return undefined;
  const id = aliases.idByAlias.get(prefixed[2]!);
  return id !== undefined && id.startsWith(`${prefixed[1]}_`) ? id : undefined;
}

const ID_KEY_ALPHABET = "abcdefghijklmnopqrstuvwxyz0123456789";
const ID_KEY_SPACE = ID_KEY_ALPHABET.length ** 4;
/*
  A 3 digit alias is hit about once in a thousand keys; this many tries
  misses with odds far below one in a billion.
*/
const MAX_ALIAS_SEARCH = 200_000;

function formatIdKey(value: number): string {
  let key = "";
  let rest = value;
  for (let index = 0; index < 4; index += 1) {
    key = ID_KEY_ALPHABET[rest % ID_KEY_ALPHABET.length] + key;
    rest = Math.floor(rest / ID_KEY_ALPHABET.length);
  }
  return key;
}

/*
  A stored id for a block the model inserted under an id of its own making
  (g821, or anything else the level 1 compiler would reject). When the
  written id has the shape of this type's short id, the stored id is picked
  so that its short id IS the written one: the next view then shows the
  block under the id the model already used. Otherwise any free id of the
  type, derived from the written id so a translation is repeatable.
*/
export function allocateIdForWrittenId({
  blockType,
  writtenId,
  isTaken,
}: {
  blockType: BlockType;
  writtenId: string;
  isTaken: (id: string) => boolean;
}): BlockId {
  const prefix = BLOCK_ID_PREFIXES[blockType];
  const letter = TYPE_LETTERS[blockType];
  const start = hashId(writtenId) % ID_KEY_SPACE;
  const isAliasShaped = letter !== undefined && new RegExp(`^${letter}\\d{${MIN_DIGITS}}$`).test(writtenId);
  if (isAliasShaped) {
    for (let step = 0; step < MAX_ALIAS_SEARCH; step += 1) {
      const candidate = `${prefix}_${formatIdKey((start + step) % ID_KEY_SPACE)}`;
      if (aliasWithDigits({ letter, id: candidate, digits: MIN_DIGITS }) === writtenId && !isTaken(candidate)) {
        return candidate;
      }
    }
  }
  for (let step = 0; step < ID_KEY_SPACE; step += 1) {
    const candidate = `${prefix}_${formatIdKey((start + step * 7919) % ID_KEY_SPACE)}`;
    if (!isTaken(candidate)) return candidate;
  }
  throw new Error(`No free ${blockType} id left.`);
}

/*
  Whether an id already has the level 1 shape for this block type.
*/
export function isLevel1IdForType({ id, blockType }: { id: string; blockType: BlockType }): boolean {
  return parseBlockId(id)?.type === blockType;
}
