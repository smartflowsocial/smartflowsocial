import { describe, expect, it } from "vitest";

import { selectNostrMashContract } from "../../../scripts/select-nostrmash-contract.mjs";

const contract = {
  openapi: "3.1.0",
  info: { title: "Fixture", version: "1" },
  paths: {
    "/api/v1/capabilities": {
      get: {
        responses: { "200": { $ref: "#/components/responses/Capability" } },
      },
    },
    "/api/v1/events/batch/counts": {
      post: {
        responses: { "200": { $ref: "#/components/responses/Capability" } },
      },
    },
  },
  components: {
    responses: {
      Capability: {
        content: {
          "application/json": {
            schema: { $ref: "#/components/schemas/Envelope" },
          },
        },
      },
    },
    schemas: {
      Envelope: {
        properties: { value: { $ref: "#/components/schemas/Counts" } },
      },
      Counts: { type: "object" },
      Unrelated: { type: "string" },
    },
  },
};

describe("NostrMash generated contract selection", () => {
  it("includes transitive components shared by the selected operations", () => {
    const selected = selectNostrMashContract(contract);
    expect(selected).toMatchObject({
      components: {
        schemas: {
          Envelope: contract.components.schemas.Envelope,
          Counts: contract.components.schemas.Counts,
        },
      },
    });
    expect(selected).not.toHaveProperty("components.schemas.Unrelated");
  });
  it("rejects unpublished dependencies and missing local references", () => {
    for (const ref of [
      "./unpinned.yaml#/Counts",
      "#/components/schemas/Missing",
    ]) {
      const altered = structuredClone(contract);
      altered.components.schemas.Envelope.properties.value.$ref = ref;
      expect(() => selectNostrMashContract(altered)).toThrow(
        /OpenAPI reference/i
      );
    }
  });
});
