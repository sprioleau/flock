/*
  Labelled chat requests for the skill-routing eval.

  `skills` is the set of markup-pipeline skills the request NEEDS (their
  tools must be on for the turn to succeed without a loadSkill step).
  Requests handled by the always-on `edit` tool (copy, colors, alignment,
  spacing, moving or removing blocks) need no skill and list none.

  Modelled on real chat requests seen in PostHog (Dec 2026), reworded, plus
  phrasings chosen to test the edges of each skill. More real cases can be
  added at run time with CLEF_EXTRA_ROUTING_CASES (a JSON file of the same
  shape, kept out of git).
*/

export interface SkillRoutingCase {
  request: string;
  skills: string[];
  previousAssistantText?: string;
}

export const SKILL_ROUTING_CASES: readonly SkillRoutingCase[] = [
  { request: "Completely redesign this email. Make it more dynamic and give it a strong call to action.", skills: ["layout"] },
  { request: "Redo the whole thing as a launch email for our new trail shoe, it should really sell", skills: ["layout"] },
  { request: "Add a two-column section after the hero with a short Design blurb and a short Send blurb.", skills: ["layout"] },
  { request: "Add a wave divider below the purple hero, same style as the one above it.", skills: ["layout"] },
  { request: "Make the why you'll love them section use a slanted background thing", skills: ["layout"] },
  { request: "Give me three options for the testimonial section so I can pick one", skills: ["layout"] },
  { request: "Add a footer with our address and an unsubscribe link", skills: ["layout"] },
  { request: "Add a stats band with three numbers under the intro", skills: ["layout"] },
  { request: "Change all the text in the email to dark navy (#1e293b).", skills: [] },
  { request: "Make the Get started button teal (#0d9488) with fully rounded corners.", skills: [] },
  { request: "Rewrite the Welcome to Flock headline to something punchier about shipping emails faster.", skills: [] },
  { request: "Tone down the headline a bit", skills: [] },
  { request: "Center everything in the hero", skills: [] },
  { request: "Move the button above the paragraph", skills: [] },
  { request: "Move the quote section so it sits right after the intro", skills: ["layout"] },
  { request: "Reorder the sections so the offer comes first", skills: ["layout"] },
  { request: "Delete the second paragraph", skills: [] },
  { request: "Make the background of the header section light grey", skills: [] },
  { request: "Bold the word free in the intro and link it to our pricing page", skills: [] },
  { request: "Undo that last change.", skills: [] },
  { request: "Check that the footer text is centered.", skills: [] },
  { request: "Fix the typo in the second heading.", skills: [] },
  { request: "Change the link color in the intro to deep red.", skills: [] },
  { request: "Make the logo a bit smaller.", skills: [] },
  { request: "Round the corners of the hero image.", skills: [] },
  { request: "The logo looks wrong, use my Allbirds logo", skills: ["images"] },
  { request: "Swap the hero photo for something warmer, maybe people outdoors", skills: ["images"] },
  { request: "Generate an illustration of a coffee cup in snow for the hero", skills: ["images"] },
  { request: "Use one of the product shots from my library in the second section", skills: ["images"] },
  { request: "Pull the brand from https://linear.app", skills: ["web-reading"] },
  { request: "Use the copy from allbirds.com/pages/our-story for the second section", skills: ["web-reading"] },
  { request: "Build the email from this page: https://example.com/winter-sale", skills: ["web-reading", "layout"] },
  { request: "Apply my Allbirds brand kit to this draft.", skills: ["brand-and-style"] },
  { request: "Put the Patagonia theme on the other draft too", skills: ["brand-and-style"] },
  { request: "Check this for problems before I send it", skills: ["review-and-send"] },
  { request: "How does it look on phones?", skills: ["review-and-send"] },
  { request: "Send me a test", skills: ["review-and-send"] },
  { request: "Show me dark mode", skills: ["review-and-send"] },
  { request: "Make one new draft for a winter coffee launch: header, hero, stats band, feature list, quote and footer.", skills: ["drafts-and-versions", "layout"] },
  { request: "Actually, create separate drafts based on these designs.", skills: ["drafts-and-versions"] },
  { request: "Go back to the version from before the redesign", skills: ["drafts-and-versions"] },
  { request: "Open the agents panel", skills: ["workspace"] },
  { request: "Create a reviewer persona that checks every claim has a source", skills: ["workspace"] },
  {
    request: "yes do that",
    previousAssistantText: "Want me to swap the placeholder hero for a generated image of the shoe on a trail?",
    skills: ["images"],
  },
  {
    request: "sure, go ahead",
    previousAssistantText: "I can rebuild the whole email around the launch with a hero, a feature grid and a footer. Shall I?",
    skills: ["layout"],
  },
  { request: "Make it more on-brand for Allbirds", skills: [] },
  { request: "Look at reallygoodemails.com/search/emails/allbirds and make ours look more like that", skills: ["web-reading", "layout"] },
];
