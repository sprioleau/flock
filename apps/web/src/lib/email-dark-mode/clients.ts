/*
  The three things inboxes do to an email in dark mode, grouped by client.
  Grouped from published inbox testing (which clients invert partially and
  which fully). No inbox publishes its algorithm, so the numbers in each
  profile are our calibration, not a spec.
*/

export type DarkModeClientId = "apple-mail" | "partial-invert" | "full-invert";

export type DarkModeBehavior = "authored-only" | "partial-invert" | "full-invert";

export interface DarkModeClient {
  id: DarkModeClientId;
  label: string;
  clients: string;
  behavior: DarkModeBehavior;
  summary: string;
}

export const DARK_MODE_CLIENTS: readonly DarkModeClient[] = [
  {
    id: "partial-invert",
    label: "Gmail Android, Outlook",
    clients: "Gmail on Android, Outlook.com, Outlook for iOS and Android, new Outlook",
    behavior: "partial-invert",
    summary: "Light backgrounds go dark and dark text goes light. Dark areas and images stay.",
  },
  {
    id: "full-invert",
    label: "Gmail iPhone, Outlook Windows",
    clients: "Gmail on iPhone and iPad, Outlook for Windows",
    behavior: "full-invert",
    summary: "Every color flips, dark areas and buttons included. Images stay.",
  },
  {
    id: "apple-mail",
    label: "Apple Mail",
    clients: "Apple Mail on iPhone, iPad and Mac, and Gmail on the web",
    behavior: "authored-only",
    summary: "Shows the email as designed unless it includes its own dark mode styles.",
  },
];

export const DEFAULT_DARK_MODE_CLIENT_ID: DarkModeClientId = "partial-invert";

export function getDarkModeClient(clientId: DarkModeClientId): DarkModeClient {
  return DARK_MODE_CLIENTS.find((client) => client.id === clientId) ?? DARK_MODE_CLIENTS[0];
}
