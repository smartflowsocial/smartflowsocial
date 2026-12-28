import { describe, expect, it, vi } from "vitest";

import { publicOutboundLookup } from "~/lib/outbound-url.server";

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
