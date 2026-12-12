// Verify the exact bytes that existing Termium installations will download.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import nacl from "tweetnacl";

const json = (path) => JSON.parse(readFileSync(path, "utf8"));
const decode = (value) => Buffer.from(value, "base64");
const lines = (value) => decode(value).toString("utf8").trim().split(/\r?\n/);
const publicKey = decode(lines(json("src-tauri/tauri.conf.json").plugins.updater.pubkey)[1]);
const candidate = process.argv[2];
let bytes, signature;
if (candidate) {
  bytes = readFileSync(candidate);
  signature = readFileSync(candidate + ".sig", "utf8");
} else {
  const meta = json("website/src/installer.json");
  const manifest = json("website/public/updates/latest.json");
  const entry = manifest.platforms["windows-x86_64"];
  assert.equal(manifest.version, meta.version);
  assert.equal(new URL(entry.url).pathname, "/download/" + meta.file);
  bytes = readFileSync("website/public/download/" + meta.file);
  assert.equal(createHash("sha256").update(bytes).digest("hex"), meta.sha256.toLowerCase());
  signature = entry.signature;
}
const [, encoded, comment, signedComment] = lines(signature);
const packet = decode(encoded);
assert.equal(packet.length, 74);
assert.equal(publicKey.length, 42);
assert.ok(publicKey.subarray(2, 10).equals(packet.subarray(2, 10)), "Updater key ID mismatch");
const algorithm = packet.toString("ascii", 0, 2);
assert.ok(algorithm === "ED" || algorithm === "Ed", "Unrecognized signature format");
const message = algorithm === "ED" ? createHash("blake2b512").update(bytes).digest() : bytes;
const key = publicKey.subarray(10);
const sig = packet.subarray(10);
assert.ok(nacl.sign.detached.verify(message, sig, key), "Installer signature mismatch");
assert.ok(comment.startsWith("trusted comment: "));
const payload = Buffer.concat([sig, Buffer.from(comment.slice("trusted comment: ".length))]);
assert.ok(nacl.sign.detached.verify(payload, decode(signedComment), key), "Signed comment mismatch");
console.log("Installer verified against the configured updater key.");
