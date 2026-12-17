import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AddProjectFlow } from "./AddProjectFlow";
let root: Root; let container: HTMLDivElement;
const added = vi.fn(); const close = vi.fn(); const posts: unknown[] = [];
let failList = false;
const repository = { name: "portal", fullName: "team/portal", url: "https://github.com/team/portal", private: true, defaultBranch: "develop", description: "Customer account app" };
beforeEach(() => {
  posts.length = 0; failList = false; added.mockReset(); close.mockReset();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); vi.stubGlobal("requestAnimationFrame", () => 0);
  container = document.createElement("div"); document.body.append(container); root = createRoot(container);
  vi.stubGlobal("fetch", vi.fn(async (url, init) => {
    if (init?.method === "POST") { posts.push(JSON.parse(init.body)); return new Response(JSON.stringify({ project: { id: 7, name: "Customer Portal", slug: "portal" } })); }
    if (String(url).includes("/project-import/")) return new Response(JSON.stringify({ repository }));
    if (failList) return new Response(JSON.stringify({ error: "GitHub is temporarily unavailable" }), { status: 502 });
    return new Response(JSON.stringify({ access: "github_app", repositories: [{ ...repository, id: "1" }] }));
  }));
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.unstubAllGlobals(); });
async function click(text: string) { const button = [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find((b) => b.textContent?.trim().startsWith(text) || b.getAttribute("aria-label") === text); expect(button, text).toBeTruthy(); await act(async () => button!.click()); }
async function render() { await act(async () => root.render(<AddProjectFlow localDesktop hostId={1} onClose={close} onAdded={added} />)); }
it("offers both sources and reviews a private GitHub project before creation", async () => {
  await render(); expect(document.body.textContent).toContain("Choose a folder"); await click("Import from GitHub");
  expect(document.body.textContent).toContain("Private"); await click("team/portal");
  expect(document.body.textContent).toContain("Review project"); expect(document.body.textContent).toContain("develop"); expect(posts).toEqual([]);
  const input = document.querySelector('[role="dialog"] input') as HTMLInputElement;
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "Customer Portal"); input.dispatchEvent(new Event("input", { bubbles: true })); });
  await click("Add project");
  expect(posts).toEqual([{ repositoryUrl: repository.url, name: "Customer Portal", description: repository.description }]); expect(added).toHaveBeenCalledWith("Customer Portal", { id: 7, name: "Customer Portal", slug: "portal", repositoryUrl: repository.url }); expect(close).toHaveBeenCalled();
});
it("can recover a failed GitHub list and return to choosing a source without a write", async () => {
  failList = true; await render(); await click("Import from GitHub"); expect(document.querySelector('[role="alert"]')?.textContent).toContain("temporarily unavailable");
  failList = false; await click("Refresh repositories"); expect(document.body.textContent).toContain("team/portal");
  await click("Change source"); expect(document.body.textContent).toContain("Choose a folder"); expect(posts).toEqual([]);
});

it("starts GitHub setup inside the picker, with a return to project import", async () => {
  const submit = vi.spyOn(HTMLFormElement.prototype, "submit").mockImplementation(function (this: HTMLFormElement) { this.remove(); });
  vi.stubGlobal("fetch", vi.fn(async (url, init) => {
    if (url === "/api/github/app") return Response.json({ app: null, installations: [], publicUrl: "https://gc.example.test" });
    if (url === "/api/github/registry") return Response.json({});
    if (url === "/api/github/app/manifest") {
      posts.push(JSON.parse(String(init?.body)));
      return Response.json({ action: "https://github.com/settings/apps/new", manifest: "{}" });
    }
    return Response.json({ access: "public", repositories: [] });
  }));
  try {
    await render();
    await click("Import from GitHub");
    expect(document.body.textContent).toContain("GitHub user or organization");
    await click("Connect GitHub");
    expect(document.querySelector('[role="dialog"] #github-public-url')).not.toBeNull();
    await click("Connect GitHub");
    expect(submit).toHaveBeenCalledOnce();
    expect(posts).toEqual([{ publicUrl: "https://gc.example.test", returnTo: "project-import" }]);
    expect(added).not.toHaveBeenCalled();
  } finally { submit.mockRestore(); }
});

it("reopens the same picker after GitHub creates the app and refreshes repository access", async () => {
  let synced = false;
  vi.stubGlobal("fetch", vi.fn(async (url) => {
    if (url === "/api/github/app") return Response.json({ app: { slug: "demo-app" }, requirements: {}, installations: [], publicUrl: "https://gc.example.test" });
    if (url === "/api/github/registry") return Response.json({});
    if (url === "/api/github/app/sync") { synced = true; return Response.json({}); }
    return Response.json(synced ? { access: "github_app", repositories: [repository] } : { access: "public", repositories: [] });
  }));
  await act(async () => root.render(<AddProjectFlow openGitHubSetup onClose={close} onAdded={added} />));
  expect(document.body.textContent).toContain("Import from GitHub");
  expect(document.querySelector('a[href="https://github.com/apps/demo-app/installations/new"]')).not.toBeNull();
  expect(document.body.textContent).not.toContain("Disconnect");
  expect(document.querySelectorAll('[role="dialog"] .gc-button-primary')).toHaveLength(1);
  expect(document.body.textContent).not.toContain("Change source");
  await click("Check repository access");
  expect(document.body.textContent).toContain("team/portal");
  expect(added).not.toHaveBeenCalled();
});

it("checks for repositories when the user returns from GitHub", async () => {
  const sync = vi.fn();
  vi.stubGlobal("fetch", vi.fn(async (url) => {
    if (url === "/api/github/app") return Response.json({ app: { slug: "demo-app" }, requirements: {}, installations: [], publicUrl: "https://gc.example.test" });
    if (url === "/api/github/registry") return Response.json({});
    if (url === "/api/github/app/sync") { sync(); return Response.json({}); }
    return Response.json(sync.mock.calls.length ? { access: "github_app", repositories: [repository] } : { access: "public", repositories: [] });
  }));
  await act(async () => root.render(<AddProjectFlow openGitHubSetup onClose={close} onAdded={added} />));
  const link = document.querySelector<HTMLAnchorElement>('a[href="https://github.com/apps/demo-app/installations/new"]')!;
  await act(async () => {
    link.addEventListener("click", (event) => event.preventDefault(), { once: true });
    link.click();
    window.dispatchEvent(new Event("focus"));
    window.dispatchEvent(new Event("focus"));
  });
  expect(sync).toHaveBeenCalledOnce();
  expect(document.body.textContent).toContain("team/portal");
});

it("hands the selected repository off to deployment setup without launching it", async () => {
  await act(async () => root.render(<AddProjectFlow deploy hostId={3} onClose={close} onAdded={added} />));
  expect(document.body.textContent).toContain("New deployment");
  expect(document.body.textContent).not.toContain("Start without source code");
  await click("Import from GitHub");
  await click("team/portal");
  expect(document.body.textContent).not.toContain("Purpose");
  expect(posts).toEqual([]);
  await click("Configure deployment");
  expect(posts).toHaveLength(1);
  expect(added).toHaveBeenCalledWith("Customer Portal", expect.objectContaining({ id: 7, repositoryUrl: repository.url }));
});
