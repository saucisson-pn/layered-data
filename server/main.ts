import { createServer } from "node:http";
import { join } from "node:path";
import process from "node:process";
import { dispatch } from "./routes/index.ts";
import { MemoryStore } from "./store/memory.ts";
import { serveStaticFile } from "./static/serve.ts";
import { sendError, STATUS } from "./http.ts";

/**
 * Composition root of the zero-dependency Node server (issue 02):
 * wires the in-memory store into the route dispatcher, falls back to
 * static files from dist/, and starts listening. This is the only
 * file that constructs adapters.
 */

const PORT = Number(process.env["PORT"] ?? "3000");
const STATIC_ROOT = join(import.meta.dirname, "..", "dist");

const store = new MemoryStore();

const server = createServer((request, response) => {
  void dispatch(request, response, { store })
    .then((handled) => {
      if (!handled && request.url !== undefined) {
        serveStaticFile(response, { staticRoot: STATIC_ROOT, requestPath: request.url });
      } else if (!handled) {
        sendError(response, {
          status: STATUS.NOT_FOUND,
          kind: "not-found",
          message: "no route and no request URL",
        });
      }
    })
    .catch((error: unknown) => {
      sendError(response, {
        status: STATUS.INTERNAL_ERROR,
        kind: "internal-error",
        message: error instanceof Error ? error.message : "unexpected server error",
      });
    });
});

server.listen(PORT, () => {
  process.stdout.write(`server: listening on http://localhost:${String(PORT)}\n`);
});
