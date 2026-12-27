import { describe, expect, it } from "vitest";
import { TOAST_MAX, TOAST_MS, toastKind } from "@/lib/client/data";

describe("live-update toasts", () => {
  it("stay 6 s and stack up to 3", () => {
    expect(TOAST_MS).toBe(6000);
    expect(TOAST_MAX).toBe(3);
  });

  it("pick the icon by what happened", () => {
    expect(toastKind({ action: "quiz.attempted", after: { passed: true } })).toBe("verified");
    expect(toastKind({ action: "quiz.attempted", after: { passed: false } })).toBe("info");
    expect(toastKind({ action: "task.verified", after: {} })).toBe("verified");
    expect(toastKind({ action: "task.status_changed", after: { status: "completed", verified_by: "emp_rahul" } })).toBe("verified");
    expect(toastKind({ action: "task.status_changed", after: { status: "in_progress" } })).toBe("info");
    expect(toastKind({ action: "nudge.sent_simulated", after: {} })).toBe("approval");
    expect(toastKind({ action: "task.verification_requested", after: {} })).toBe("approval");
    expect(toastKind({ action: "agents.run", after: { created: 2 } })).toBe("approval");
    expect(toastKind({ action: "agents.run", after: { created: 0 } })).toBe("info");
    expect(toastKind({ action: "nudge.plan_change_approved", after: {} })).toBe("plan");
    expect(toastKind({ action: "pulse.given", after: {} })).toBe("info");
  });
});
