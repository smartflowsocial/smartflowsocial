import { describe, expect, it, vi } from "vitest";

import {
  isAllowedOutboundUrl,
  publicOutboundLookup,
} from "~/lib/outbound-url.server";

const dns = vi.hoisted(() => ({ lookup: vi.fn() }));
vi.mock("node:dns", () => dns);

describe("outbound HTTP socket DNS policy", () => {
  it("only returns the resolved public address selected for the connection", () => {
    const addresses = [{ address: "1.1.1.1", family: 4 }];
    dns.lookup.mockImplementationOnce(
      (
        _host: string,
        _options: object,
        callback: (
          error: null,
          addresses: Array<{ address: string; family: number }>
        ) => void
      ) => callback(null, addresses)
    );
    const done = vi.fn();

    publicOutboundLookup("service.example.test", { all: true }, done);

    expect(done).toHaveBeenCalledWith(null, addresses);
  });

  it("rejects a host if its resolved addresses include private space", () => {
    dns.lookup.mockImplementationOnce(
      (
        _host: string,
        _options: object,
        callback: (
          error: null,
          addresses: Array<{ address: string; family: number }>
        ) => void
      ) =>
        callback(null, [
          { address: "1.1.1.1", family: 4 },
          { address: "127.0.0.1", family: 4 },
        ])
    );
    const done = vi.fn();

    publicOutboundLookup("service.example.test", { all: true }, done);

    expect(done).toHaveBeenCalledWith(expect.any(Error), "");
  });
});

describe("outbound URL checks", () => {
  it("allows public https URLs", () => {
    expect(isAllowedOutboundUrl("https://lnurl.example.com/pay")).toBe(true);
  });

  it("rejects private, loopback, metadata, and credentialed URLs", () => {
    const blocked = [
      "https://127.0.0.1/latest",
      "https://localhost/pay",
      "https://169.254.169.254/",
      "https://10.1.2.3/pay",
      "https://192.168.1.9/pay",
      "https://2130706433/",
      "https://0177.0.0.1/",
      "https://[::1]/",
      "https://user:pass@example.com/pay",
      "https://metadata.google.internal/",
    ];
    for (const url of blocked) {
      expect(isAllowedOutboundUrl(url)).toBe(false);
    }
  });

  it("rejects plain http unless insecure http is explicitly allowed", () => {
    expect(isAllowedOutboundUrl("http://lnurl.example.com/pay")).toBe(false);
    expect(
      isAllowedOutboundUrl("http://lnurl.example.com/pay", {
        allowInsecureHttp: true,
      })
    ).toBe(true);
  });
});
