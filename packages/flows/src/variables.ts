import type { FlowVariables } from "./model";

/*
  Variables: a name in braces, such as {setting}, inside a Text or Prompt
  node. Each value typed for it makes one more version of the text, and
  several variables multiply (2 settings x 3 moods = 6 versions).

  A name with no values yet stays in the text as typed, so writing
  "{setting}" never breaks a flow before its values exist.
*/

const VARIABLE_PATTERN = /\{([A-Za-z][\w-]{0,39})\}/g;

/*
  Names used in the text, in the order they first appear, each once.
*/
export function findVariableNames(text: string): string[] {
  const names: string[] = [];
  for (const match of text.matchAll(VARIABLE_PATTERN)) {
    const name = match[1] as string;
    if (!names.includes(name)) {
      names.push(name);
    }
  }
  return names;
}

/*
  The variables that will fan out: used in the text and given at least one
  non-empty value.
*/
export function activeVariables({
  text,
  variables,
}: {
  text: string;
  variables: FlowVariables | undefined;
}): { name: string; values: string[] }[] {
  return findVariableNames(text)
    .map((name) => ({
      name,
      values: (variables?.[name] ?? []).map((value) => value.trim()).filter((value) => value.length > 0),
    }))
    .filter((variable) => variable.values.length > 0);
}

export function countVariableCombinations({
  text,
  variables,
}: {
  text: string;
  variables: FlowVariables | undefined;
}): number {
  return activeVariables({ text, variables }).reduce((product, variable) => product * variable.values.length, 1);
}

export type ExpandedText = {
  text: string;
  /*
    The values that made this version, in variable order ("café", "warm").
  */
  labels: string[];
};

/*
  Every version of the text, first variable slowest, so the list reads
  café-warm, café-cool, beach-warm, beach-cool.
*/
export function expandVariables({
  text,
  variables,
}: {
  text: string;
  variables: FlowVariables | undefined;
}): ExpandedText[] {
  const active = activeVariables({ text, variables });
  let versions: { values: Record<string, string>; labels: string[] }[] = [{ values: {}, labels: [] }];
  for (const variable of active) {
    versions = versions.flatMap((version) =>
      variable.values.map((value) => ({
        values: { ...version.values, [variable.name]: value },
        labels: [...version.labels, value],
      })),
    );
  }
  return versions.map((version) => ({
    text: text.replace(VARIABLE_PATTERN, (whole, name: string) => version.values[name] ?? whole),
    labels: version.labels,
  }));
}
