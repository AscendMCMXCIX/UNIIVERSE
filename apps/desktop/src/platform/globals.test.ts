import { describe, expect, it } from "vitest";
import "./globals";

/*
  The settings src/platform/globals.ts makes before any web-app module evaluates. zod's attempt to
  compile a parser, refused by the shell's policy, is reported by the browser as a violation
  (e2e/release.spec.ts, the policy check); here, that zod never tries.
*/

describe("the desktop's globals", () => {
  it("give the shared server code a Buffer", () => {
    expect(typeof (globalThis as { Buffer?: unknown }).Buffer).toBe("function");
  });

  it("tell zod to parse without compiling, so parsing never calls new Function, which the shell's policy refuses", async () => {
    const constructed: unknown[][] = [];
    const original = globalThis.Function;
    globalThis.Function = new Proxy(original, {
      construct(target, args, newTarget) {
        constructed.push(args);
        return Reflect.construct(target, args, newTarget) as object;
      },
    });
    try {
      const { z } = await import("zod");
      expect(z.config().jitless).toBe(true);
      const schema = z.object({ name: z.string(), games: z.number().int(), tags: z.array(z.string()) });
      expect(schema.parse({ name: "ADC", games: 277, tags: ["demo"] })).toEqual({ name: "ADC", games: 277, tags: ["demo"] });
      expect(constructed).toEqual([]);
    } finally {
      globalThis.Function = original;
    }
  });
});
