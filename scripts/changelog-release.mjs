// Turns the "## [Unreleased]" section of CHANGELOG.md into "## [<version>] - <date>"
// and opens a new empty Unreleased section. Used by the Prepare release workflow.
// Usage: node scripts/changelog-release.mjs <version> [yyyy-mm-dd]
import { readFileSync, writeFileSync } from 'node:fs';

const [version, date = new Date().toISOString().slice(0, 10)] = process.argv.slice(2);
if (!/^\d+\.\d+\.\d+$/.test(version ?? '')) {
  console.error('Usage: node scripts/changelog-release.mjs <x.y.z> [yyyy-mm-dd]');
  process.exit(1);
}

const path = new URL('../CHANGELOG.md', import.meta.url);
const text = readFileSync(path, 'utf8');
if (text.includes(`## [${version}]`)) {
  console.log(`CHANGELOG already has ${version}`);
  process.exit(0);
}

const heading = `## [${version}] - ${date}`;
const unreleased = /^## \[Unreleased\][^\n]*\n([\s\S]*?)(?=^## \[|(?![\s\S]))/m;
const match = unreleased.exec(text);
let body = match ? match[1].trim() : '';
if (!body) {
  body = '### Changed\n- Maintenance release.';
}
const section = `## [Unreleased]\n\n${heading}\n\n${body}\n\n`;
const next = match
  ? text.replace(unreleased, section)
  : text.replace(/^## \[/m, `${section}## [`);
writeFileSync(path, next);
console.log(`CHANGELOG: ${heading}`);
