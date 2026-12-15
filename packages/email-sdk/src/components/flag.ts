/*
  FLOCK_COMPONENT_INSTANCES=1 turns component instances on for agents: the
  markup grammar teaches them and the edit script's component verbs are
  advertised. Off by default; with it off every prompt, view and render is
  byte-identical to before. The document model always understands stored
  components, so a document made while the flag was on keeps rendering.
*/
export function isComponentInstancesEnabled(value: string | undefined): boolean {
  return value === "1" || value === "true";
}
