import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { POST as postAttribute } from "@/app/api/referrals/attribute/route";
import { GET as getList } from "@/app/api/referrals/list/route";
import { GET as getOverview } from "@/app/api/referrals/overview/route";

const mockGetServerSession = vi.fn();
vi.mock("@/lib/auth/session", () => ({
  getServerSession: () => mockGetServerSession(),
}));

const mockGetReferralOverviewForUser = vi.fn();
const mockGetReferralListForUser = vi.fn();
const mockAttributeReferralToUser = vi.fn();

vi.mock("@/lib/services/referrals", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/services/referrals")>();
  return {
    ...actual,
    getReferralOverviewForUser: (...args: unknown[]) =>
      mockGetReferralOverviewForUser(...args),
    getReferralListForUser: (...args: unknown[]) =>
      mockGetReferralListForUser(...args),
    attributeReferralToUser: (...args: unknown[]) =>
      mockAttributeReferralToUser(...args),
  };
});

describe("Phase 3.5: Referral API Routes", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("rejects unauthorized requests with 401 across all referral endpoints", async () => {
    mockGetServerSession.mockResolvedValue(null);

    expect((await getOverview()).status).toBe(401);
    expect(
      (
        await getList(
          new NextRequest("http://localhost:3000/api/referrals/list"),
        )
      ).status,
    ).toBe(401);
    expect(
      (
        await postAttribute(
          new NextRequest("http://localhost:3000/api/referrals/attribute", {
            method: "POST",
            body: JSON.stringify({ code: "HAF-ABCDEFGH" }),
          }),
        )
      ).status,
    ).toBe(401);
  });

  it("validates query parameters and forwards authenticated userId on overview and list", async () => {
    mockGetServerSession.mockResolvedValue({ user: { id: "user_ref_1" } });
    mockGetReferralOverviewForUser.mockResolvedValue({
      referralCode: "HAF-ABCD2345",
      referralLink: "http://localhost:3000/signup?ref=HAF-ABCD2345",
    });
    mockGetReferralListForUser.mockResolvedValue({
      items: [],
      pagination: { page: 2, limit: 10, total: 0, totalPages: 0, hasMore: false },
      filters: { page: 2, limit: 10, status: "qualified" },
    });

    const ovRes = await getOverview();
    expect(ovRes.status).toBe(200);
    expect(mockGetReferralOverviewForUser).toHaveBeenCalledWith("user_ref_1");

    const badListRes = await getList(
      new NextRequest("http://localhost:3000/api/referrals/list?page=0"),
    );
    expect(badListRes.status).toBe(400);

    const listRes = await getList(
      new NextRequest(
        "http://localhost:3000/api/referrals/list?page=2&limit=10&status=qualified",
      ),
    );
    expect(listRes.status).toBe(200);
    expect(mockGetReferralListForUser).toHaveBeenCalledWith("user_ref_1", {
      page: 2,
      limit: 10,
      status: "qualified",
    });
  });

  it("handles attribution validation, self-referral/conflict errors, and success", async () => {
    mockGetServerSession.mockResolvedValue({ user: { id: "user_new_1" } });

    const badJsonRes = await postAttribute(
      new NextRequest("http://localhost:3000/api/referrals/attribute", {
        method: "POST",
        body: "{not-json",
      }),
    );
    expect(badJsonRes.status).toBe(400);

    mockAttributeReferralToUser.mockResolvedValueOnce({
      ok: false,
      status: 409,
      error: "Referral attribution is already established and cannot be changed.",
    });
    const conflictRes = await postAttribute(
      new NextRequest("http://localhost:3000/api/referrals/attribute", {
        method: "POST",
        body: JSON.stringify({ code: "HAF-ABCD2345" }),
      }),
    );
    expect(conflictRes.status).toBe(409);

    mockAttributeReferralToUser.mockResolvedValueOnce({
      ok: true,
      attribution: {
        id: "refattr_1",
        referrerUserId: "user_ref_1",
        referredUserId: "user_new_1",
        referralCodeUsed: "HAF-ABCD2345",
        attributedAt: "2026-12-08T12:00:00.000Z",
      },
    });
    const okRes = await postAttribute(
      new NextRequest("http://localhost:3000/api/referrals/attribute", {
        method: "POST",
        body: JSON.stringify({ code: "HAF-ABCD2345" }),
      }),
    );
    expect(okRes.status).toBe(201);
    expect(okRes.headers.get("set-cookie")).toContain("hafnir_ref=;");
    expect(okRes.headers.get("set-cookie")).toContain("Max-Age=0");
  });

  it("consumes hafnir_ref cookie on empty POST and clears cookie on success, invalid, or rejected outcomes", async () => {
    mockGetServerSession.mockResolvedValue({ user: { id: "user_new_1" } });

    // 1. Successful cookie consumption
    mockAttributeReferralToUser.mockResolvedValueOnce({
      ok: true,
      attribution: {
        id: "refattr_cookie_1",
        referrerUserId: "user_ref_1",
        referredUserId: "user_new_1",
        referralCodeUsed: "HAF-ABCD2345",
        attributedAt: "2026-12-08T12:00:00.000Z",
      },
    });
    const cookieOkRes = await postAttribute(
      new NextRequest("http://localhost:3000/api/referrals/attribute", {
        method: "POST",
        headers: { cookie: "hafnir_ref=HAF-ABCD2345" },
      }),
    );
    expect(cookieOkRes.status).toBe(201);
    expect(mockAttributeReferralToUser).toHaveBeenCalledWith({
      referredUserId: "user_new_1",
      code: "HAF-ABCD2345",
    });
    expect(cookieOkRes.headers.get("set-cookie")).toContain("hafnir_ref=;");
    expect(cookieOkRes.headers.get("set-cookie")).toContain("Max-Age=0");

    // 2. Rejected established account (403) clears cookie
    mockAttributeReferralToUser.mockResolvedValueOnce({
      ok: false,
      status: 403,
      error: "Referral attribution is only permitted for newly registered accounts.",
    });
    const rejectedRes = await postAttribute(
      new NextRequest("http://localhost:3000/api/referrals/attribute", {
        method: "POST",
        headers: { cookie: "hafnir_ref=HAF-ABCD2345" },
      }),
    );
    expect(rejectedRes.status).toBe(403);
    expect(rejectedRes.headers.get("set-cookie")).toContain("hafnir_ref=;");
    expect(rejectedRes.headers.get("set-cookie")).toContain("Max-Age=0");

    // 3. Invalid cookie format (400) clears cookie without calling service
    const invalidCookieRes = await postAttribute(
      new NextRequest("http://localhost:3000/api/referrals/attribute", {
        method: "POST",
        headers: { cookie: "hafnir_ref=x" },
      }),
    );
    expect(invalidCookieRes.status).toBe(400);
    expect(invalidCookieRes.headers.get("set-cookie")).toContain("hafnir_ref=;");
    expect(invalidCookieRes.headers.get("set-cookie")).toContain("Max-Age=0");
    expect(mockAttributeReferralToUser).toHaveBeenCalledTimes(2);
  });
});
