import { describe, expect, it } from "vitest";
import { accountId, normalizeScheme, platformIdKey, resolvePlatformId, snowflakeTime } from "./platform-id";

describe("resolvePlatformId", () => {
  it("tells the scheme of a bare id from its shape", () => {
    expect(resolvePlatformId("github", "583231")).toEqual({ scheme: "id", id: "583231" });
    expect(resolvePlatformId("GitHub", "MDQ6VXNlcjU4MzIzMQ==")).toEqual({ scheme: "node_id", id: "MDQ6VXNlcjU4MzIzMQ==" });
    expect(resolvePlatformId("bluesky", "did:plc:z72i7hdynmk6r22z27h6tvur")?.scheme).toBe("did");
    expect(resolvePlatformId("youtube", "UC_x5XG1OV2P6uZZ5FSM9Ttw")?.scheme).toBe("channel");
    expect(resolvePlatformId("tiktok", "MS4wLjABAAAAv7iSuuXDJGDvJkmH_vz1qkDZYo1apxgzaxdBSeIuPiM")?.scheme).toBe("sec_uid");
  });

  it("writes Steam's three spellings as one ID64", () => {
    const id64 = { scheme: "id64", id: "76561197960287930" };
    expect(resolvePlatformId("steam", "76561197960287930")).toEqual(id64);
    expect(resolvePlatformId("steam", "STEAM_0:0:11101")).toEqual(id64);
    expect(resolvePlatformId("steam", "STEAM_1:0:11101")).toEqual(id64);
    expect(resolvePlatformId("steam", "[U:1:22202]")).toEqual(id64);
    expect(resolvePlatformId("steam", "[U:1:22202]", "id3")).toEqual(id64);
  });

  it("reads the sign of a Telegram number as its kind", () => {
    expect(resolvePlatformId("telegram", "123456789")).toEqual({ scheme: "user", id: "123456789" });
    expect(resolvePlatformId("telegram", "-1001234567890")).toEqual({ scheme: "channel", id: "1234567890" });
    expect(resolvePlatformId("telegram", "1234567890", "channel")).toEqual({ scheme: "channel", id: "1234567890" });
    expect(resolvePlatformId("telegram", "-4567")).toEqual({ scheme: "chat", id: "4567" });
  });

  it("tells a Telegram group from a channel by size, not by a -100 prefix", () => {
    // A group's number can start with 100; a channel's has 13 digits.
    expect(resolvePlatformId("telegram", "-100123")).toEqual({ scheme: "chat", id: "100123" });
    expect(resolvePlatformId("telegram", "-100123456789")).toEqual({ scheme: "chat", id: "100123456789" });
    expect(resolvePlatformId("telegram", "-1000123456789")).toEqual({ scheme: "channel", id: "123456789" });
    expect(resolvePlatformId("telegram", "-1012345678901")).toEqual({ scheme: "channel", id: "12345678901" });
    expect(resolvePlatformId("telegram", "-1001234567890", "channel")).toEqual({ scheme: "channel", id: "1234567890" });
    expect(resolvePlatformId("telegram", "-20000000000000")).toBeNull();
  });

  it("drops the Reddit prefix and case", () => {
    expect(resolvePlatformId("reddit", "t2_ABC12")).toEqual({ scheme: "id", id: "abc12" });
  });

  it("keeps a Mastodon local id to its server and never guesses the server", () => {
    expect(resolvePlatformId("mastodon", "13179")).toBeNull();
    expect(resolvePlatformId("mastodon", "13179", "local")).toBeNull();
    expect(resolvePlatformId("mastodon", "13179", "Local@Fosstodon.org")).toEqual({
      scheme: "local@fosstodon.org",
      id: "13179",
    });
    expect(resolvePlatformId("mastodon", "https://Mastodon.Social/users/Gargron")).toEqual({
      scheme: "uri",
      id: "https://mastodon.social/users/Gargron",
    });
  });

  it("does not compare what fits no scheme of a known platform", () => {
    expect(resolvePlatformId("github", "octocat")).toBeNull();
    expect(resolvePlatformId("steam", "22202")).toBeNull();
    expect(resolvePlatformId("github", "")).toBeNull();
    expect(resolvePlatformId("", "42")).toBeNull();
    expect(resolvePlatformId("github", "42", "not a scheme!")).toBeNull();
  });

  it("takes any value on other platforms, numbers too", () => {
    expect(resolvePlatformId("discord", 42)).toEqual({ scheme: "id", id: "42" });
    expect(resolvePlatformId("fórum", " abc ")).toEqual({ scheme: "id", id: "abc" });
    expect(resolvePlatformId("constructor", "1")).toEqual({ scheme: "id", id: "1" });
  });

  it("reads the id of an account's data", () => {
    expect(accountId({ platform: "x", platform_id: "12", id_scheme: "id" })).toEqual({ scheme: "id", id: "12" });
    expect(accountId({ platform: "x" })).toBeNull();
  });
});

describe("normalizeScheme", () => {
  it("lowers the kind and the server", () => {
    expect(normalizeScheme(" User_ID@StackOverflow.com ")).toBe("user_id@stackoverflow.com");
    expect(normalizeScheme("local@https://www.fosstodon.org/about")).toBe("local@fosstodon.org");
    expect(normalizeScheme("a@b@c")).toBeNull();
    expect(normalizeScheme("local@")).toBeNull();
  });
});

describe("platformIdKey", () => {
  it("writes the main scheme bare, as keys were before schemes", () => {
    expect(platformIdKey("github", { scheme: "id", id: "42" })).toBe("account:github#42");
    expect(platformIdKey("steam", { scheme: "id64", id: "76561197960287930" })).toBe("account:steam#76561197960287930");
    expect(platformIdKey("Twitter", { scheme: "id", id: "12" })).toBe("account:x#12");
    expect(platformIdKey("fórum", { scheme: "id", id: "abc" })).toBe("account:fórum#abc");
  });

  it("names any other scheme", () => {
    expect(platformIdKey("github", { scheme: "node_id", id: "U_x" })).toBe("account:github#node_id:U_x");
    expect(platformIdKey("mastodon", { scheme: "local@a.social", id: "1" })).toBe("account:mastodon#local@a.social:1");
    expect(platformIdKey("constructor", { scheme: "id", id: "1" })).toBe("account:constructor#1");
  });
});

describe("snowflakeTime", () => {
  it("reads the creation time of Discord and X snowflakes", () => {
    expect(snowflakeTime("discord", { scheme: "id", id: "175928847299117063" })).toBe("2016-04-30T11:18:25.796Z");
    expect(snowflakeTime("twitter", { scheme: "id", id: "1212092628029698048" })).toBe("2019-12-31T19:26:16.771Z");
  });

  it("gives nothing for sequential ids, other platforms or schemes", () => {
    expect(snowflakeTime("x", { scheme: "id", id: "783214" })).toBeNull();
    expect(snowflakeTime("github", { scheme: "id", id: "175928847299117063" })).toBeNull();
    expect(snowflakeTime("discord", { scheme: "other", id: "175928847299117063" })).toBeNull();
    expect(snowflakeTime("discord", null)).toBeNull();
    expect(snowflakeTime("constructor", { scheme: "id", id: "175928847299117063" })).toBeNull();
  });
});
