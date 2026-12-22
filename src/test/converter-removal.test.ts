import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  owner: vi.fn(),
  audit: vi.fn(),
  d1: vi.fn(),
}));
vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => ({
    inputValidator: () => ({ handler: (fn: (a: unknown) => unknown) => fn }),
  }),
}));
vi.mock("../lib/auth.server", () => ({
  requireOwner: mocks.owner,
  audit: mocks.audit,
  AuthError: class extends Error {
    status = 403;
  },
}));
vi.mock("../lib/backend.server", () => ({ d1: mocks.d1 }));
import { studioUploadDone } from "../lib/upload.functions";

describe("converter removal", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.owner.mockResolvedValue({ uid: "owner" });
    mocks.audit.mockResolvedValue(undefined);
  });
  it("completes an original video upload without writing a conversion job", async () => {
    const key = "media/originals/a-1.mp4";
    await expect(studioUploadDone({ data: { token: "owner-token", key } })).resolves.toEqual({
      ok: true,
    });
    expect(mocks.owner).toHaveBeenCalledWith("owner-token");
    expect(mocks.audit).toHaveBeenCalledWith({ uid: "owner" }, "media.upload.done", key, "ok");
    expect(mocks.d1).not.toHaveBeenCalled();
  });
});
