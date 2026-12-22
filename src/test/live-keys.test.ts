import { describe, expect, it } from "vitest";
import { bucketStore } from "../lib/static-publisher.server";

describe("tests cannot reach the live site", () => {
  it("has no storage or database keys while tests run", () => {
    for (const name of ["R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY", "CLOUDFLARE_D1_DATABASE_ID"])
      expect(process.env[name]).toBeUndefined();
  });
  it("gets no live storage to publish visitor files to", async () => {
    expect(await bucketStore()).toBeNull();
  });
});
