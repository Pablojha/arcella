// The auth service's version: a hash of exactly what goes into its binary (backend-springboot/pom.xml and src/main),
// with line endings normalised so every checkout agrees. CI names each binary it builds with it, and the API downloads
// the one built from the source it was deployed with (fetch-auth-service.mjs). `node scripts/auth-service-version.mjs`
// prints it.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../backend-springboot/', import.meta.url));

function filesIn(dir) {
  return fs
    .readdirSync(path.join(ROOT, dir), { withFileTypes: true })
    .flatMap((entry) => (entry.isDirectory() ? filesIn(`${dir}/${entry.name}`) : [`${dir}/${entry.name}`]))
    .sort();
}

export function authServiceVersion() {
  const hash = crypto.createHash('sha256');
  for (const file of ['pom.xml', ...filesIn('src/main')]) {
    hash.update(`${file}\0`);
    hash.update(fs.readFileSync(path.join(ROOT, file), 'utf8').replace(/\r\n/g, '\n'));
    hash.update('\0');
  }
  return hash.digest('hex').slice(0, 16);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) console.log(authServiceVersion());
