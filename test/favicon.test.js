// Site icons at fixed addresses: /favicon.ico (16, 32, 48 px), PNGs at multiples of 48 px for search results, the Apple icon and the
// web manifest. Made from the logo in Settings, or from the generated mark without one.
// In-process, no network. Run: node --test test/favicon.test.js
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import { createApp } from "../src/web/app.js";
import { icoFromPngs } from "../src/render/favicon.js";

const field = (html, name) => (html.match(new RegExp(`name="${name}" value="([^"]*)"`)) || [])[1];

async function newBlog() {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "quillo-icon-"));
  const { app, ctx } = createApp({ dataDir, production: true, outbound: false, mailTransport: { jsonTransport: true }, mailDelayMs: 0, setupToken: "test-setup" });
  let cookie = "";
  const req = async (p, { method = "GET", form, headers = {} } = {}) => {
    const h = { origin: "http://localhost", cookie, ...headers };
    let body;
    if (form) {
      body = new URLSearchParams(form);
      h["content-type"] = "application/x-www-form-urlencoded";
    }
    const res = await app.request(`http://localhost${p}`, { method, headers: h, body, redirect: "manual" });
    const set = res.headers.getSetCookie().map((c) => c.split(";")[0]).filter((c) => !c.endsWith("="));
    if (set.length) cookie = set.join("; ");
    return res;
  };
  const setup = await (await req("/admin/setup")).text();
  await req("/admin/setup", { method: "POST", form: { _csrf: field(setup, "_csrf"), setup_token: "test-setup", site_url: "http://localhost", site_title: "Trail Notes", name: "Kim Owner", email: "kim@example.com", password: "correct horse battery" } });
  return { app, ctx, get: (p, headers) => app.request(`http://localhost${p}`, { headers }) };
}

// The images inside an .ico: [{ width, offset, size }].
function icoEntries(buf) {
  assert.equal(buf.readUInt16LE(0), 0);
  assert.equal(buf.readUInt16LE(2), 1, "an icon file");
  return Array.from({ length: buf.readUInt16LE(4) }, (_, i) => ({ width: buf.readUInt8(6 + 16 * i) || 256, size: buf.readUInt32LE(6 + 16 * i + 8), offset: buf.readUInt32LE(6 + 16 * i + 12) }));
}

describe("site icons", () => {
  test("icoFromPngs writes a valid header that points at each PNG", async () => {
    const pngs = await Promise.all([16, 48].map(async (size) => ({ size, png: await sharp({ create: { width: size, height: size, channels: 4, background: "#ff0000" } }).png().toBuffer() })));
    const ico = icoFromPngs(pngs);
    const entries = icoEntries(ico);
    assert.deepEqual(entries.map((e) => e.width), [16, 48]);
    for (const [i, e] of entries.entries()) assert.deepEqual(ico.subarray(e.offset, e.offset + e.size), pngs[i].png);
  });

  test("without a logo: the generated mark at fixed addresses, linked from every page", async () => {
    const b = await newBlog();
    const html = await (await b.get("/")).text();
    assert.match(html, /<link rel="icon" href="\/favicon.ico" sizes="48x48">/);
    assert.match(html, /<link rel="icon" href="\/favicon-96x96.png" type="image\/png" sizes="96x96">/);
    assert.match(html, /<link rel="apple-touch-icon" href="\/apple-touch-icon.png">/);
    assert.match(html, /<link rel="manifest" href="\/site.webmanifest">/);

    const ico = await b.get("/favicon.ico");
    assert.equal(ico.status, 200);
    assert.equal(ico.headers.get("content-type"), "image/x-icon");
    const buf = Buffer.from(await ico.arrayBuffer());
    const entries = icoEntries(buf);
    assert.deepEqual(entries.map((e) => e.width), [16, 32, 48]);
    for (const e of entries) {
      const meta = await sharp(buf.subarray(e.offset, e.offset + e.size)).metadata();
      assert.equal(meta.format, "png");
      assert.equal(meta.width, e.width);
      assert.equal(meta.height, e.width);
    }

    for (const [name, size] of [["favicon-96x96.png", 96], ["favicon-192x192.png", 192], ["favicon-512x512.png", 512], ["apple-touch-icon.png", 180]]) {
      const res = await b.get(`/${name}`);
      assert.equal(res.status, 200, name);
      assert.equal(res.headers.get("content-type"), "image/png");
      const meta = await sharp(Buffer.from(await res.arrayBuffer())).metadata();
      assert.deepEqual([meta.width, meta.height], [size, size], name);
    }
    const apple = await sharp(Buffer.from(await (await b.get("/apple-touch-icon.png")).arrayBuffer())).stats();
    assert.equal(apple.isOpaque, true, "the Apple icon has no transparency");

    const etag = (await b.get("/favicon-96x96.png")).headers.get("etag");
    assert.ok(etag);
    assert.equal((await b.get("/favicon-96x96.png", { "if-none-match": etag })).status, 304);

    const manifest = await (await b.get("/site.webmanifest")).json();
    assert.equal(manifest.name, "Trail Notes");
    assert.deepEqual(manifest.icons.map((i) => i.sizes), ["192x192", "512x512"]);
  });

  test("with a logo: the icons are made from it, square, and change when the logo changes", async () => {
    const b = await newBlog();
    const before = Buffer.from(await (await b.get("/favicon-96x96.png")).arrayBuffer());
    // A wide logo: it is fitted inside the square, not cropped.
    const rel = "2026/11/logo-0123456789abcdef.png";
    const file = path.join(b.ctx.mediaDir, rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, await sharp({ create: { width: 300, height: 120, channels: 3, background: "#2B6CB0" } }).png().toBuffer());
    const logo = b.ctx.store.media.insert({ path: rel, original_name: "logo.png", mime: "image/png", width: 300, height: 120, size: fs.statSync(file).size }, null);
    b.ctx.store.settings.set({ logo_id: logo.id });

    const res = await b.get("/favicon-96x96.png");
    const buf = Buffer.from(await res.arrayBuffer());
    assert.notDeepEqual(buf, before, "made from the logo, not the mark");
    const meta = await sharp(buf).metadata();
    assert.deepEqual([meta.width, meta.height], [96, 96]);
    const { data } = await sharp(buf).raw().toBuffer({ resolveWithObject: true });
    assert.equal(data[3], 0, "the corner above a wide logo stays transparent");
    const centre = (48 * 96 + 48) * 4;
    assert.deepEqual([data[centre], data[centre + 1], data[centre + 2]], [0x2b, 0x6c, 0xb0], "the logo's colour fills the middle");

    const html = await (await b.get("/")).text();
    assert.match(html, /<link rel="icon" href="\/favicon.ico" sizes="48x48">/, "the fixed address, not the logo's /media address");
  });
});
