import { describe, expect, it } from "vitest";
import { clientIp, tooManyAttempts } from "./sign-in";

/*
  The sign-in core's two pure parts (docs/2.0/PLAN.md, phase 8; server design §3.7), moved from the
  website's sign-in action unchanged: whose address an attempt counts against, and the throttle's
  sentence. The website's sign-in, its first-owner setup and the password change use both, and the
  desktop's sign-in will.
*/

describe("the sign-in core's pure parts", () => {
  it("reads the client's address as the sign-in always has: the first x-forwarded-for entry, else x-real-ip", () => {
    expect(clientIp(new Headers({ "x-forwarded-for": " 203.0.113.7 , 10.0.0.1" }))).toBe("203.0.113.7");
    expect(clientIp(new Headers({ "x-forwarded-for": "203.0.113.7", "x-real-ip": "198.51.100.4" }))).toBe("203.0.113.7");
    expect(clientIp(new Headers({ "x-real-ip": "198.51.100.4" }))).toBe("198.51.100.4");
    // An empty forwarded entry is no address.
    expect(clientIp(new Headers({ "x-forwarded-for": " , 10.0.0.1", "x-real-ip": "198.51.100.4" }))).toBe("198.51.100.4");
    expect(clientIp(new Headers())).toBeNull();
  });

  it("words the throttle's refusal in whole minutes, rounded up, as the sign-in form always has", () => {
    expect(tooManyAttempts(1)).toBe("Too many failed attempts. Try again in 1 minute.");
    expect(tooManyAttempts(60)).toBe("Too many failed attempts. Try again in 1 minute.");
    expect(tooManyAttempts(61)).toBe("Too many failed attempts. Try again in 2 minutes.");
    expect(tooManyAttempts(900)).toBe("Too many failed attempts. Try again in 15 minutes.");
  });
});
