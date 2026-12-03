import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { wmnAccount } from "./wmn";

const account = (site: string, url = "https://example.com/ana", username = "ana", category = "social") =>
  wmnAccount(site, category, url, username);

describe("account of a WhatsMyName entry", () => {
  it("uses our platform ids where there is one", () => {
    expect(account("GitHub (User)")).toMatchObject({ platform: "github", handle: "ana" });
    expect(account("GitHub (Gists)")).toMatchObject({ platform: "github", handle: "ana" });
    expect(account("YouTube User2")?.platform).toBe("youtube");
  });

  it("keeps different namespaces of one company apart", () => {
    expect(account("YouTube User")?.platform).toBe("youtube-user");
    expect(account("YouTube Channel")?.platform).toBe("youtube-channel");
    expect(account("Arch Linux GitLab")?.platform).toBe("arch-linux-gitlab");
  });

  it("drops accents from Latin letters only", () => {
    expect(account("Fórum Exemplo")?.platform).toBe("forum-exemplo");
    expect(account("Música & Vídeo")?.platform).toBe("musica-video");
    expect(account("Военное обозрение")?.platform).toBe("военное-обозрение");
    expect(account("Мой Сайт")?.platform).toBe("мой-сайт");
  });

  it("puts the server in the handle of a federated account", () => {
    expect(account("Fosstodon.org (Mastodon Instance)", "https://fosstodon.org/@ana")).toMatchObject({
      platform: "mastodon",
      handle: "ana@fosstodon.org",
    });
    expect(account("masto.ai", "https://masto.ai/@ana")?.handle).toBe("ana@masto.ai");
    expect(account("Bluesky Username")?.handle).toBe("ana.bsky.social");
    expect(account("Bluesky Domain as User", "https://bsky.app/profile/ana.com", "ana.com")?.handle).toBe("ana.com");
  });

  it("makes no account of searches, mentions and archives", () => {
    for (const site of ["Mastodon API", "Internet Archive Username Mentions", "Instagram_archives", "HudsonRock"]) {
      expect(account(site)).toBeNull();
    }
    expect(account("Twitter archived profile", undefined, undefined, "archived")).toBeNull();
  });

  it("names every entry of the pinned dataset", () => {
    const path = new URL("../../src-tauri/resources/wmn/wmn-data.json", import.meta.url);
    const { sites } = JSON.parse(readFileSync(path, "utf8")) as {
      sites: { name: string; cat: string; uri_check: string; uri_pretty?: string }[];
    };
    const unnamed = sites.filter((s) => {
      const a = wmnAccount(s.name, s.cat, (s.uri_pretty ?? s.uri_check).replaceAll("{account}", "ana"), "ana");
      return a !== null && !a.platform;
    });
    expect(unnamed).toEqual([]);
  });
});
