/*
  The one switch for the visual design judge (app/api/design-judge): ON
  unless NEXT_PUBLIC_FLOCK_DESIGN_JUDGE is exactly "false".

  NEXT_PUBLIC_ because both halves read it. The chat client skips the call
  entirely when it is off (no request, no "Checking the design" beat), and
  the route refuses to spend a model call when it is off, so a deployment
  whose client bundle predates the flip still costs nothing.

  The literal `process.env.NEXT_PUBLIC_…` read is required: Next inlines
  public variables into client bundles only when they are spelled out.
*/
export function isDesignJudgeEnabled(): boolean {
  return process.env.NEXT_PUBLIC_FLOCK_DESIGN_JUDGE !== "false";
}
