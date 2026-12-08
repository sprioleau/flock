import posthog from "posthog-js";

/*
  PostHog in the browser: web analytics (pageviews, pageleave, web vitals),
  session replay, and exception autocapture. Next.js runs this file once,
  before the app hydrates.

  Requests go through `/ph` on our own origin (rewrites in next.config.ts),
  so ad blockers that drop *.posthog.com do not silently empty the charts.

  No token, no PostHog: local dev and previews without the variable boot and
  run exactly as before.
*/
const projectToken = process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN;

if (projectToken !== undefined && projectToken.length > 0) {
  posthog.init(projectToken, {
    api_host: "/ph",
    ui_host: process.env.NEXT_PUBLIC_POSTHOG_UI_HOST ?? "https://us.posthog.com",
    defaults: "2026-08-30",
    /*
      Anonymous visitors are the product's front door (no sign-up to edit),
      so they count; identified profiles are only made for claimed accounts
      (lib/observability/PostHogIdentify.tsx).
    */
    person_profiles: "identified_only",
    capture_exceptions: true,
    session_recording: {
      /*
        Email copy typed into the editor is the customer's content; inputs
        are masked by default and that stays on.
      */
      maskAllInputs: true,
    },
  });
}
