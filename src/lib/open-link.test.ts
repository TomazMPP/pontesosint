import { beforeEach, describe, expect, it, vi } from "vitest";
import { isTauri } from "@tauri-apps/api/core";
import { openUrl } from "@tauri-apps/plugin-opener";
import { toast } from "@/components/ui/toast";
import { openableUrl, openLink } from "./open-link";

vi.mock("@tauri-apps/api/core", () => ({ isTauri: vi.fn() }));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn() }));
vi.mock("@/components/ui/toast", () => ({ toast: { error: vi.fn() } }));

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(isTauri).mockReturnValue(true);
});

describe("openableUrl", () => {
  it("takes only http and https, normalized", () => {
    expect(openableUrl("https://exämple.com/a")).toBe("https://xn--exmple-cua.com/a");
    expect(openableUrl("http://exemplo.org/a b")).toBe("http://exemplo.org/a%20b");
    expect(openableUrl("javascript:alert(1)")).toBeNull();
    expect(openableUrl("file:///c:/x")).toBeNull();
    expect(openableUrl("nada")).toBeNull();
    expect(openableUrl("")).toBeNull();
    expect(openableUrl(null)).toBeNull();
  });

  it("refuses a user or password that can pose as the domain", () => {
    expect(openableUrl("https://banco.com.br@golpe.example/")).toBeNull();
    expect(openableUrl("https://a:b@c.example")).toBeNull();
  });

  it("refuses an address longer than a report link may be", () => {
    const base = "https://exemplo.org/";
    expect(openableUrl(base + "a".repeat(8000 - base.length))).not.toBeNull();
    expect(openableUrl(base + "a".repeat(8001 - base.length))).toBeNull();
  });
});

describe("openLink", () => {
  it("opens the normalized address", async () => {
    await openLink("https://exemplo.org/a b");
    expect(openUrl).toHaveBeenCalledWith("https://exemplo.org/a%20b");
  });

  it("opens nothing for an address it refuses, and says why", async () => {
    await openLink("https://banco.com.br@golpe.example/");
    await openLink("javascript:alert(1)");
    expect(openUrl).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalledTimes(2);
    expect(vi.mocked(toast.error).mock.calls[0]).toEqual([
      "Este link não abre",
      "O app só abre links http ou https, sem usuário nem senha antes do domínio.",
    ]);
  });

  it("says why an address did not open", async () => {
    vi.mocked(openUrl).mockRejectedValue(new Error("sem navegador"));
    await openLink("https://exemplo.org/");
    expect(toast.error).toHaveBeenCalledWith("Não foi possível abrir o link", new Error("sem navegador"));
  });
});
