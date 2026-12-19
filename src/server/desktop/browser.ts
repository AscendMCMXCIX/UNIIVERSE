/**
 * What only a browser sends (docs/2.0/PLAN.md, phase 8): Origin, which the Fetch standard adds to every
 * request but a GET or a HEAD and to every CORS request, or Sec-Fetch-Site (Fetch Metadata). The
 * desktop's shell sends neither, and nor does Node's fetch, which does send Sec-Fetch-Mode, so that
 * header alone says nothing. Next checks Origin for server actions only, never for route handlers, so
 * without this rule a hostile page could make its visitors' browsers call the desktop's endpoints (sign-in
 * guesses from many addresses among them). The desktop's endpoints answer such a request 403, in the
 * route proxy and in their own prelude. The proxy loads this module, so it imports nothing.
 */
export function fromBrowser(headers: Pick<Headers, "has">): boolean {
  return headers.has("origin") || headers.has("sec-fetch-site");
}
