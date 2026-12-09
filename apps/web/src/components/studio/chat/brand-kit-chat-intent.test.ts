import { describe, expect, it } from "vitest";
import { readBrandKitGenerationIntent } from "./brand-kit-chat-intent";

describe("readBrandKitGenerationIntent", () => {
  it("recognizes explicit create and update requests and normalizes a bare domain", () => {
    expect(readBrandKitGenerationIntent("Create a brand kit for resend.com")).toEqual({
      sourceUrl: "https://resend.com",
    });
    expect(
      readBrandKitGenerationIntent(
        "Update my brand kit to be based on this other website: https://posthog.com/docs.",
      ),
    ).toEqual({ sourceUrl: "https://posthog.com/docs" });
  });

  it("does not hijack ordinary brand-kit viewing, theme, or inspiration requests", () => {
    expect(readBrandKitGenerationIntent("Show me the brand kit for resend.com")).toBeNull();
    expect(readBrandKitGenerationIntent("Apply the brand theme from resend.com")).toBeNull();
    expect(readBrandKitGenerationIntent("Take inspiration from resend.com")).toBeNull();
  });

  it("requires an actionable brand-kit request and a real website URL", () => {
    expect(readBrandKitGenerationIntent("Update my brand kit based on a new website")).toBeNull();
    expect(readBrandKitGenerationIntent("Create a brand kit based on resend")).toBeNull();
    expect(readBrandKitGenerationIntent("Create a brand kit based on example.test/path?q=1")).toEqual(
      { sourceUrl: "https://example.test/path?q=1" },
    );
  });

  it("treats pulling the brand or branding from a website as a brand-kit request", () => {
    expect(readBrandKitGenerationIntent("Pull the brand from https://linear.app")).toEqual({
      sourceUrl: "https://linear.app",
    });
    expect(readBrandKitGenerationIntent("grab our branding off linear.app/home")).toEqual({
      sourceUrl: "https://linear.app/home",
    });
    expect(readBrandKitGenerationIntent("Scrape the brand of resend.com please")).toEqual({
      sourceUrl: "https://resend.com",
    });
    expect(readBrandKitGenerationIntent("Import branding from www.stripe.com.")).toEqual({
      sourceUrl: "https://www.stripe.com",
    });
  });

  it("leaves using a brand's details inside an email as an ordinary edit", () => {
    expect(
      readBrandKitGenerationIntent("Use the brand colors from linear.app in this email"),
    ).toBeNull();
    expect(readBrandKitGenerationIntent("Pull the brand colors from linear.app")).toBeNull();
    expect(readBrandKitGenerationIntent("Make the email match the brand at linear.app")).toBeNull();
    expect(readBrandKitGenerationIntent("Pull the brand from my old newsletter")).toBeNull();
  });

  it("treats making a brand kit from a website as a brand-kit request", () => {
    expect(readBrandKitGenerationIntent("Make a brand kit from https://www.allbirds.com")).toEqual({
      sourceUrl: "https://www.allbirds.com",
    });
    expect(readBrandKitGenerationIntent("make me a brand kit for linear.app")).toEqual({
      sourceUrl: "https://linear.app",
    });
  });
});
