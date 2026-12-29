import { describe, expect, it } from "vitest";
import { plainOfflineReason } from "./offlineReason";

describe("plain AI-offline reasons", () => {
  it("never shows a server setting name", () => {
    for (const r of ["GROQ_API_KEY is not set", "GEMINI_API_KEY is not set", null, "HTTP 500", "daily limit reached (200 calls)", "request timed out"]) expect(plainOfflineReason(r)).not.toMatch(/[A-Z]{3,}_[A-Z]/);
    expect(plainOfflineReason("GROQ_API_KEY is not set")).toBe("no AI key on this server");
    expect(plainOfflineReason("daily limit reached")).toBe("daily AI limit reached");
  });
});
