import { afterEach, describe, expect, it, vi } from "vitest";
import { sendToTracker, trackerProjects } from "../../src/worker/lib/tracker-sync";
import type { Env } from "../../src/worker/env";
import { createTestDb } from "./sqlite-adapter";

function setup() {
  const { db, raw } = createTestDb();
  raw.exec(`INSERT INTO divisions (id, slug, name, legal_name) VALUES (1,'elec-qatar','Elec Qatar','Elec Qatar W.L.L.'), (2,'eq-technical','EQ Technical','EQ Technical W.L.L.')`);
  raw.exec(`INSERT INTO clients (id, code, name) VALUES (1,'10357','Vendome'), (2,'90001','Demo Hotel (Demo)')`);
  raw.exec(`INSERT INTO projects (id, division_id, client_id, seq, code, description, status, site_location, tracker_division) VALUES
    (1, 1, 1, 1, '10357-1', 'AMC VENDOME 2026', 'open', 'Lusail', 'MEP DIVISION'),
    (2, 2, 1, 2, '10357-2', 'BOILER', 'in_progress', NULL, 'MEP DIVISION'),
    (3, 1, 2, 1, '90001-1', 'DEMO', 'open', NULL, NULL)`);
  return db as unknown as D1Database;
}

describe("projects sent to the Workforce Tracker", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("sends code, client and division; Tracker division only for Elec Qatar; never demo projects", async () => {
    const list = await trackerProjects(setup());
    expect(list).toEqual([
      { code: "10357-1", client: "Vendome", division: "Elec Qatar", tracker_division: "MEP DIVISION", description: "AMC VENDOME 2026", site: "Lusail", status: "open" },
      { code: "10357-2", client: "Vendome", division: "EQ Technical", tracker_division: null, description: "BOILER", site: null, status: "in_progress" },
    ]);
    expect((await trackerProjects(setup(), [2])).map((p) => p.code)).toEqual(["10357-2"]);
  });

  it("posts with the shared secret, and does nothing when the link is not set up", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ ok: true, added: 1, updated: 0, skipped: 0 })));
    vi.stubGlobal("fetch", fetchMock);
    const list = await trackerProjects(setup(), [1]);
    expect(await sendToTracker({} as Env, list)).toEqual({ ok: false, error: "The link to the Workforce Tracker is not set up." });
    expect(fetchMock).not.toHaveBeenCalled();
    const env = { TRACKER_URL: "https://tracker.test/", TRACKER_SYNC_SECRET: "s3cret" } as Env;
    expect(await sendToTracker(env, list)).toEqual({ ok: true, added: 1, updated: 0, skipped: 0 });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://tracker.test/api/sync/projects");
    expect((init.headers as Record<string, string>).authorization).toBe("Bearer s3cret");
  });
});
