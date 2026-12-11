import { describe, expect, it } from "vitest";
import { DATA_DRAGON_ORIGIN } from "@/domain/player-card";
import { IMAGE_PRECONNECT, imageSrc } from "./image-src";

/*
  The image seam on the website (src/lib/image-src.ts): every address comes back exactly as it was
  given, so the website's images load from where they always did, and the layouts keep connecting
  to Data Dragon early. The desktop's own module (apps/desktop/src/platform/image-src.ts) has its
  tests beside it.
*/

describe("the website's image addresses", () => {
  it("are the addresses the shared code builds, unchanged", () => {
    const addresses = [
      "https://ddragon.leagueoflegends.com/cdn/16.22.1/img/champion/Aatrox.png",
      "https://ddragon.leagueoflegends.com/cdn/img/champion/splash/Ahri_0.jpg",
      "https://raw.communitydragon.org/latest/plugins/rcp-fe-lol-static-assets/global/default/images/ranked-mini-crests/gold.svg",
      "/api/avatars/3f2a6c1e-9b4d-4e8f-a1b2-c3d4e5f60718?v=2",
      "/api/card-banners/3f2a6c1e-9b4d-4e8f-a1b2-c3d4e5f60718?v=7",
      "/api/branding/logo-static?v=1764000000000",
      "/api/public/avatars/3f2a6c1e-9b4d-4e8f-a1b2-c3d4e5f60718?v=2",
      "/resource-icons/op.gg.png",
      "data:image/png;base64,iVBORw0KGgo=",
      "blob:https://uniiverse.example/0a1b2c3d",
      "",
    ];
    for (const address of addresses) expect(imageSrc(address)).toBe(address);
  });

  it("lets null and undefined through", () => {
    expect(imageSrc(null)).toBeNull();
    expect(imageSrc(undefined)).toBeUndefined();
  });

  it("preconnect to Data Dragon", () => {
    expect(IMAGE_PRECONNECT).toBe(DATA_DRAGON_ORIGIN);
    expect(IMAGE_PRECONNECT).toBe("https://ddragon.leagueoflegends.com");
  });
});
