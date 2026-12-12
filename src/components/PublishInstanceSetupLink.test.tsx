// @vitest-environment-options {"url":"https://temporary.example.test/onboarding"}
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import PublishInstanceStep from "./PublishInstanceStep";

it("continues from the matching HTTPS setup link without republishing or verifying it again", async () => {
  const container = document.createElement("div");
  const root = createRoot(container);
  const complete = vi.fn();
  const request = vi.fn(async () => ({ ok: true, json: async () => ({
    mode: "quick_tunnel", publicUrl: "https://temporary.example.test", lastVerification: null,
  }) }));
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", request);
  try {
    await act(async () => root.render(<PublishInstanceStep onComplete={complete} />));
    const button = [...container.querySelectorAll("button")].find(b => b.textContent?.includes("Continue to server scan"));
    expect(button?.disabled).toBe(false);
    await act(async () => button!.click());
    expect(complete).toHaveBeenCalledOnce();
    expect(request).toHaveBeenCalledExactlyOnceWith("/api/instance/publish", { cache: "no-store" });
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});
