import { Readable } from "node:stream";
import { Hono } from "hono";
import { storage, verifyStorageSignature } from "../../storage";

export const fileRoutes = new Hono();

/**
 * Signed file delivery.
 *
 * Every generated asset (images, audio, MP4s) is fetched through here rather
 * than from the filesystem, so access control is identical for local disk and
 * for an object store later. Supports HTTP Range because video seeking is
 * otherwise broken in every browser.
 */
fileRoutes.get("/*", async (c) => {
  const url = new URL(c.req.url);
  const prefix = "/api/files/";
  const encodedKey = url.pathname.slice(prefix.length);
  if (!encodedKey) return c.json({ error: "missing key" }, 400);

  const key = encodedKey
    .split("/")
    .map((segment) => decodeURIComponent(segment))
    .join("/");

  const check = verifyStorageSignature(
    key,
    c.req.query("exp"),
    c.req.query("sig"),
  );
  if (!check.ok) {
    return c.json({ error: "forbidden", reason: check.reason }, 403);
  }

  if (!(await storage.exists(key))) {
    return c.json({ error: "not found" }, 404);
  }

  const info = await storage.stat(key);
  const rangeHeader = c.req.header("range");
  const baseHeaders: Record<string, string> = {
    "Content-Type": info.contentType,
    "Cache-Control": "private, max-age=300",
    "Accept-Ranges": "bytes",
  };

  if (!rangeHeader) {
    return new Response(Readable.toWeb(storage.readStream(key)) as ReadableStream, {
      headers: { ...baseHeaders, "Content-Length": String(info.bytes) },
    });
  }

  const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
  if (!match) {
    return new Response("invalid range", {
      status: 416,
      headers: { "Content-Range": `bytes */${info.bytes}` },
    });
  }

  const [, rawStart, rawEnd] = match;
  const start = rawStart ? Number(rawStart) : 0;
  const end = rawEnd ? Math.min(Number(rawEnd), info.bytes - 1) : info.bytes - 1;

  if (Number.isNaN(start) || Number.isNaN(end) || start > end) {
    return new Response("invalid range", {
      status: 416,
      headers: { "Content-Range": `bytes */${info.bytes}` },
    });
  }

  return new Response(
    Readable.toWeb(storage.readStream(key, { start, end })) as ReadableStream,
    {
      status: 206,
      headers: {
        ...baseHeaders,
        "Content-Length": String(end - start + 1),
        "Content-Range": `bytes ${start}-${end}/${info.bytes}`,
      },
    },
  );
});
