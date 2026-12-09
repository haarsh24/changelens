import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import { buildDemo, DEMO_FILE } from "../../../scripts/build-demo";

describe("homepage demo", () => {
  it("is exactly what the engine says today", async () => {
    const committed = JSON.parse(await readFile(DEMO_FILE, "utf8"));
    expect(committed, "run `npm run demo` to regenerate it").toEqual(await buildDemo());
  });

  it("tells the headline story", async () => {
    const ripple = (await buildDemo()).ripples["sym:src/lib/users.ts#getUser"]!;
    expect(ripple.mustFiles).toBe(3);
    expect(ripple.routes).toBe(2);
    expect(ripple.pages).toBe(2);
    expect(ripple.affected["route:GET /api/profile"]!.tier).toBe("must_update");
    expect(ripple.affected["page:/orders"]!.tier).toBe("check");
  });
});
