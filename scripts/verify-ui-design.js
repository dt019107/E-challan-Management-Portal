/**
 * Gravitas UI Design Contract Validator (DESIGN.md)
 * Checks:
 *  1. Balanced curly braces across all css/*.css files
 *  2. Zero backdrop-filter rules across css/, index.html, and js/
 *  3. Zero infinite idle CSS/inline animations across css/, index.html, and js/
 *  4. Zero .btn--icon buttons missing aria-label in index.html
 */
const fs = require("fs");
const path = require("path");

const cssFiles = fs.readdirSync("css").filter(f => f.endsWith(".css")).map(f => path.join("css", f));
const jsFiles = fs.readdirSync("js").filter(f => f.endsWith(".js")).map(f => path.join("js", f));
const allFiles = ["index.html", ...cssFiles, ...jsFiles];

const failures = [];

// 1. CSS brace balance
for (const file of cssFiles) {
  const src = fs.readFileSync(file, "utf8");
  let depth = 0;
  for (const ch of src) {
    if (ch === "{") depth++;
    else if (ch === "}") depth--;
  }
  if (depth !== 0) {
    failures.push(`${file}:1 — unbalanced CSS braces (net depth ${depth})`);
  }
}

// 2. Zero backdrop-filter & 3. Zero infinite idle animations
for (const file of allFiles) {
  const lines = fs.readFileSync(file, "utf8").split("\n");
  lines.forEach((line, idx) => {
    const trimmed = line.trim();
    if (/backdrop-filter\s*:/.test(line)) {
      failures.push(`${file}:${idx + 1} — forbidden backdrop-filter: ${trimmed.slice(0, 100)}`);
    }
    if (/animation\s*:[^;]*\binfinite\b/.test(line)) {
      failures.push(`${file}:${idx + 1} — forbidden infinite animation: ${trimmed.slice(0, 100)}`);
    }
  });
}

// 4. Zero .btn--icon missing aria-label in index.html
{
  const lines = fs.readFileSync("index.html", "utf8").split("\n");
  lines.forEach((line, idx) => {
    if (/btn--icon/.test(line) && /<button\b/.test(line) && !/aria-label\s*=/.test(line)) {
      failures.push(`index.html:${idx + 1} — .btn--icon missing aria-label: ${line.trim().slice(0, 100)}`);
    }
  });
}

if (failures.length === 0) {
  console.log(`VERDICT: PASS — Checked ${allFiles.length} files (${cssFiles.length} CSS, ${jsFiles.length} JS, index.html); 0 DESIGN.md violations.`);
  process.exit(0);
} else {
  console.log(`VERDICT: FAIL — ${failures.length} DESIGN.md violation(s) found:`);
  for (const f of failures) {
    console.log("  " + f);
  }
  process.exit(1);
}
