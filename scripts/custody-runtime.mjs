import { constants } from "node:fs";
import { access, stat } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import pg from "pg";

const roles = ["creator", "user", "financial"];
const configurationErrors = new Set([
  "EACCES",
  "EPERM",
  "28P01",
  "28000",
  "3D000",
]);

/** @param {string} role */
async function probeRole(role) {
  const prefix = "NOSTRMASH_" + role.toUpperCase() + "_CUSTODY_";
  const connectionString = process.env[prefix + "DATABASE_URL"];
  const generation = process.env[prefix + "GENERATION"];
  const digest = process.env[prefix + "DIGEST"];
  if (!connectionString && !generation && !digest)
    return { role, status: "disabled" };
  if (
    !connectionString ||
    !/^[1-9][0-9]{0,15}$/.test(generation ?? "") ||
    !/^[a-f0-9]{64}$/.test(digest ?? "")
  ) {
    return { role, status: "configuration_error" };
  }

  let client;
  try {
    const url = new URL(connectionString);
    if (!["postgresql:", "postgres:"].includes(url.protocol) || !url.username) {
      return { role, status: "configuration_error" };
    }
    client = new pg.Client({
      connectionString,
      connectionTimeoutMillis: 1200,
      query_timeout: 1200,
    });
  } catch {
    return { role, status: "configuration_error" };
  }

  try {
    if (client.host.startsWith("/")) {
      try {
        if (!(await stat(client.host)).isDirectory())
          return { role, status: "configuration_error" };
        await access(client.host, constants.X_OK);
      } catch {
        // A missing/inaccessible socket directory indicates a runtime mount error.
        return { role, status: "configuration_error" };
      }
      const socket = join(client.host, ".s.PGSQL." + client.port);
      await access(socket, constants.W_OK);
    }
    await client.connect();
    await client.query("SELECT 1");
    return { role, status: "healthy" };
  } catch (error) {
    // A socket missing from a traversable mount is normal during tunnel restart.
    return {
      role,
      status: configurationErrors.has(error?.code)
        ? "configuration_error"
        : "unavailable",
    };
  } finally {
    await client.end().catch(() => {});
  }
}

export function probeCustodyRuntime() {
  return Promise.all(roles.map(probeRole));
}

export function hasCustodyConfigurationError(results) {
  return results.some((result) => result.status === "configuration_error");
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const results = await probeCustodyRuntime();
  console.log(JSON.stringify({ uid: process.getuid?.(), custody: results }));
  if (hasCustodyConfigurationError(results)) process.exitCode = 78;
}
