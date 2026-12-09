/*
  next/server in the desktop.

  after(): on the web, work scheduled after a response (a background refresh tick, a Riot sync after an
  account change, a field-metrics write). All of it is the server's job: the desktop never calls Riot
  and never runs the scheduler, so the work is dropped here and happens on the server when the action
  that asked for it runs there.

  NextRequest/NextResponse belong to route handlers, which the desktop does not load; minimal
  stand-ins keep shared modules that name them loadable.
*/

export function after(_task: Promise<unknown> | (() => unknown)): void {}

export function connection(): Promise<void> {
  return Promise.resolve();
}

export class NextRequest extends Request {}

export class NextResponse extends Response {
  static json(body: unknown, init?: ResponseInit): NextResponse {
    return new NextResponse(JSON.stringify(body), { ...init, headers: { "content-type": "application/json", ...(init?.headers as Record<string, string> | undefined) } });
  }
  static redirect(url: string | URL, status = 307): NextResponse {
    return new NextResponse(null, { status, headers: { location: String(url) } });
  }
  static next(): NextResponse {
    return new NextResponse(null);
  }
}
