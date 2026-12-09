import { describe, expect, it } from "vitest";
import { displayName, getUser } from "@/lib/users";

describe("users", () => {
  it("reads a user", async () => {
    expect(await getUser("1")).toBeDefined();
  });
  it("shows a name", () => {
    expect(displayName({ id: "1", email: "a@b.c", name: "" })).toBe("a@b.c");
  });
});
