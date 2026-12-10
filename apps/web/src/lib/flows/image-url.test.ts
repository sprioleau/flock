import { describe, expect, it } from "vitest";
import { toSecureImageUrl } from "./image-url";

describe("toSecureImageUrl", () => {
  it("reads a public http link over https", () => {
    expect(toSecureImageUrl("http://www.example.com/logo.jpg?v=1")).toBe("https://www.example.com/logo.jpg?v=1");
  });

  it("keeps https links as they are", () => {
    expect(toSecureImageUrl(" https://cdn.example.com/a.png ")).toBe("https://cdn.example.com/a.png");
  });

  it("leaves local and private hosts on http so they are still refused", () => {
    expect(toSecureImageUrl("http://localhost:3000/secret.png")).toBe("http://localhost:3000/secret.png");
    expect(toSecureImageUrl("http://10.0.0.1/a.png")).toBe("http://10.0.0.1/a.png");
    expect(toSecureImageUrl("http://[::1]/a.png")).toBe("http://[::1]/a.png");
    expect(toSecureImageUrl("http://printer.local/a.png")).toBe("http://printer.local/a.png");
  });
});
