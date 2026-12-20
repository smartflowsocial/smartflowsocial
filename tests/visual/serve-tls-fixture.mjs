import { readFile } from "node:fs/promises";
import { request } from "node:http";
import { createServer } from "node:https";

const [keyFile, certificateFile] = process.argv.slice(2);
const origin = new URL(process.env.VISUAL_ORIGIN);
if (
  origin.protocol !== "https:" ||
  origin.hostname !== "127.0.0.1" ||
  !origin.port
) {
  throw new Error(
    "The TLS qualification proxy requires an explicit loopback port"
  );
}

const tls = {
  key: await readFile(keyFile),
  cert: await readFile(certificateFile),
};

createServer(tls, (incoming, outgoing) => {
  const app = request({
    hostname: "127.0.0.1",
    port: process.env.PORT ?? 3000,
    method: incoming.method,
    path: incoming.url,
    headers: {
      ...incoming.headers,
      host: origin.host,
      "x-forwarded-host": origin.host,
      "x-forwarded-proto": "https",
    },
  });
  app.on("response", (response) => {
    outgoing.writeHead(response.statusCode, response.headers);
    response.pipe(outgoing);
  });
  app.on("error", () => {
    if (!outgoing.headersSent) outgoing.writeHead(502);
    outgoing.end();
  });
  incoming.pipe(app);
}).listen(Number(origin.port), origin.hostname);
