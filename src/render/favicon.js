// Site icons at fixed addresses (/favicon.ico, /favicon-96x96.png, ...), made from the logo in Settings or, without one, from the
// generated mark. Search engines show a site's icon in results only when it is square, a multiple of 48 px and at an address that
// doesn't change; an uploaded logo's /media address carries a content hash and can be any size, so it isn't enough on its own.
import crypto from "node:crypto";
import sharp from "sharp";

// The PNG icons and their sizes. favicon.ico holds 16, 32 and 48 px.
export const PNG_ICONS = { "favicon-96x96.png": 96, "favicon-192x192.png": 192, "favicon-512x512.png": 512, "apple-touch-icon.png": 180 };
export const ICON_NAMES = ["favicon.ico", ...Object.keys(PNG_ICONS)];
const ICO_SIZES = [16, 32, 48];

// A square PNG of the given size. The picture is fitted inside, never cropped; the corners stay transparent, except on the Apple
// icon, which iOS shows on black when it has transparency.
function squarePng(input, size, opaque) {
  const bg = { r: 255, g: 255, b: 255, alpha: opaque ? 1 : 0 };
  let img = sharp(input, { density: 384 }).resize(size, size, { fit: "contain", background: bg });
  if (opaque) img = img.flatten({ background: "#ffffff" });
  return img.png({ compressionLevel: 9 }).toBuffer();
}

// An .ico file whose images are PNGs (every current browser and search engine reads these).
export function icoFromPngs(entries) {
  const header = Buffer.alloc(6 + 16 * entries.length);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(entries.length, 4);
  let offset = header.length;
  entries.forEach(({ size, png }, i) => {
    const at = 6 + 16 * i;
    header.writeUInt8(size >= 256 ? 0 : size, at);
    header.writeUInt8(size >= 256 ? 0 : size, at + 1);
    header.writeUInt8(0, at + 2);
    header.writeUInt8(0, at + 3);
    header.writeUInt16LE(1, at + 4);
    header.writeUInt16LE(32, at + 6);
    header.writeUInt32LE(png.length, at + 8);
    header.writeUInt32LE(offset, at + 12);
    offset += png.length;
  });
  return Buffer.concat([header, ...entries.map((e) => e.png)]);
}

const made = new Map();

// The bytes of one icon. `source.key` names the picture (the logo's path, which changes with its content, or the mark's SVG) and
// `source.input` is a file path or a Buffer. Results are kept in memory per picture, so a new logo gives new icons at once.
export async function iconFile(source, name) {
  const key = `${source.key}\n${name}`;
  const hit = made.get(key);
  if (hit) return hit;
  let body;
  if (name === "favicon.ico") body = icoFromPngs(await Promise.all(ICO_SIZES.map(async (size) => ({ size, png: await squarePng(source.input, size, false) }))));
  else body = await squarePng(source.input, PNG_ICONS[name], name === "apple-touch-icon.png");
  if (made.size >= 40) made.clear();
  const icon = { body, etag: `"${crypto.createHash("sha1").update(body).digest("hex").slice(0, 20)}"`, type: name.endsWith(".ico") ? "image/x-icon" : "image/png" };
  made.set(key, icon);
  return icon;
}
