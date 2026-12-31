// Publish docs/site to Firebase Hosting. Cloud Build runs this (cloudbuild.yaml).
//
//   node scripts/deploy-docs.mjs [--dry-run]
//
// The docs own their whole Hosting site, so a release is exactly what the build made.
// Cloud Build signs in as its own service account. Elsewhere, the gcloud login is used.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const dir = join(root, "docs/site");
const site = process.env.FIREBASE_SITE || "bitlariat-design";
const api = "https://firebasehosting.googleapis.com/v1beta1";
const dryRun = process.argv.includes("--dry-run");

const config = {
  headers: [
    {
      glob: "**",
      headers: {
        "Cache-Control": "max-age=600",
        // The docs run no JavaScript. The iframe is the one YouTube example on the ratio page.
        "Content-Security-Policy": [
          "default-src 'none'",
          "style-src 'self' 'unsafe-inline'",
          "img-src 'self' data:",
          "font-src 'self' data:",
          "frame-src https://www.youtube.com",
          "form-action 'self'",
          "base-uri 'none'",
          "frame-ancestors 'self'",
        ].join("; "),
        "X-Frame-Options": "SAMEORIGIN",
        "X-Content-Type-Options": "nosniff",
        "Referrer-Policy": "strict-origin-when-cross-origin",
        "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
        "Cross-Origin-Opener-Policy": "same-origin",
      },
    },
    { glob: "**/*.woff2", headers: { "Cache-Control": "max-age=604800" } },
  ],
};

// Path on the site → hash of the gzipped file
const files = {};
const contents = new Map();
for (const entry of readdirSync(dir, { recursive: true, withFileTypes: true })) {
  if (!entry.isFile() || entry.name.startsWith(".")) continue;
  const file = join(entry.parentPath, entry.name);
  const gz = gzipSync(readFileSync(file), { level: 9 });
  const hash = createHash("sha256").update(gz).digest("hex");
  files[file.slice(dir.length).replaceAll("\\", "/")] = hash;
  contents.set(hash, gz);
}
if (!existsSync(join(dir, "index.html"))) throw new Error("No docs/site/index.html. Build first.");
console.log(`${Object.keys(files).length} files for ${site}`);
if (dryRun) process.exit(0);

async function getToken() {
  if (!process.env.CLOUD_BUILD) {
    return execFileSync("gcloud", ["auth", "print-access-token"], { encoding: "utf8" }).trim();
  }
  const res = await fetch(
    "http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token",
    { headers: { "metadata-flavor": "Google" } },
  );
  if (!res.ok) throw new Error(`Google sign-in failed: ${res.status} ${await res.text()}`);
  return (await res.json()).access_token;
}

const token = await getToken();

async function call(method, url, body) {
  const isFile = Buffer.isBuffer(body);
  const res = await fetch(url.startsWith("http") ? url : `${api}/${url}`, {
    method,
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": isFile ? "application/octet-stream" : "application/json",
    },
    body: isFile ? body : JSON.stringify(body),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${url}: ${res.status} ${text}`);
  return text && !isFile ? JSON.parse(text) : {};
}

const { name: version } = await call("POST", `sites/${site}/versions`, { config });
const paths = Object.entries(files);
let uploaded = 0;
for (let i = 0; i < paths.length; i += 1000) {
  const { uploadRequiredHashes = [], uploadUrl } = await call("POST", `${version}:populateFiles`, {
    files: Object.fromEntries(paths.slice(i, i + 1000)),
  });
  // A few at a time: the first deploy sends every file
  const queue = [...uploadRequiredHashes];
  await Promise.all(
    Array.from({ length: 10 }, async () => {
      for (let hash = queue.pop(); hash; hash = queue.pop()) {
        await call("POST", `${uploadUrl}/${hash}`, contents.get(hash));
        uploaded++;
      }
    }),
  );
}
await call("PATCH", `${version}?updateMask=status`, { status: "FINALIZED" });
await call("POST", `sites/${site}/releases?versionName=${version}`, {
  message: process.env.COMMIT_SHA ? `Docs ${process.env.COMMIT_SHA.slice(0, 7)}` : "Docs",
});
console.log(`Published ${version}, ${uploaded} files uploaded`);
