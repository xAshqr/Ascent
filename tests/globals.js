// Pages load several plain scripts into one global scope; a name declared twice breaks the page.
const fs = require("fs");
const decl = t => new Set([...t.matchAll(/^(?:const|let|var|function|class)\s+(\w+)/gm)].map(m => m[1]));
let bad = 0;
// the iPhone web app (pwa/) uses its own files plus the shared ones from ui/
const pages = [...fs.readdirSync("ui").filter(f => f.endsWith(".html")).map(f => "ui/" + f), "pwa/index.html"];
const read = (dir, f) => fs.readFileSync(fs.existsSync(dir + f) ? dir + f : "ui/" + f, "utf8");
for (const path of pages) {
  const dir = path.slice(0, path.lastIndexOf("/") + 1), page = path;
  const html = fs.readFileSync(path, "utf8");
  const files = [...html.matchAll(/<script src="([^"]+)"><\/script>/g)].map(m => m[1]);
  const seen = new Map();
  const sources = [...files.map(f => [f, read(dir, f)]), ...[...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m, i) => [page + " inline " + (i + 1), m[1]])];
  for (const [name, src] of sources) for (const id of decl(src)) {
    if (seen.has(id)) { console.error(`${page}: "${id}" declared in both ${seen.get(id)} and ${name}`); bad++; } else seen.set(id, name);
  }
}
if (bad) process.exit(1); console.log("no clashing globals");
