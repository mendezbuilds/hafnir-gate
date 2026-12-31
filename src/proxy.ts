import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { evaluateCountryAccess } from "@/lib/security/country-block";

export function proxy(request: NextRequest) {
  const decision = evaluateCountryAccess({
    pathname: request.nextUrl.pathname,
    method: request.method,
    headers: request.headers,
  });

  if (!decision.blocked) {
    return NextResponse.next();
  }

  if (decision.isApiAction) {
    return NextResponse.json(
      {
        error:
          "This action is not available in your region. Confirming or checking existing transactions remains available.",
      },
      { status: 451 },
    );
  }

  return NextResponse.rewrite(new URL("/blocked", request.url), {
    status: 451,
  });
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|images/|charting_library/).*)"],
};
