// Joins lift/src into the single file lift.html:  node lift/tools/build_page.mjs   (--check only compares)
import fs from "node:fs";
const at = p => new URL("../" + p, import.meta.url), read = p => fs.readFileSync(at(p), "utf8");
const model = read("src/biomech.js").replace(/^export /gm, "");
const names = [...read("src/biomech.js").matchAll(/^export (?:const|function|class) (\w+)/gm)].map(m => m[1]);
const code = `const B = (() => {\n${model}\nreturn { ${names.join(", ")} };\n})();\n` + read("src/app.js").replace(/^import .*\n/m, "");
const parts = { META: read("src/anatomy.json"), DATA: fs.readFileSync(at("src/anatomy.bin")).toString("base64"), CODE: code };
const page = read("src/page.html").replace(/\/\*(META|DATA|CODE)\*\//g, (_, k) => parts[k]);
if (process.argv.includes("--check")) { if (fs.readFileSync(at("../lift.html"), "utf8") !== page) { console.error("lift.html is out of date"); process.exit(1); } }
else fs.writeFileSync(at("../lift.html"), page);
console.log("lift.html", (page.length / 1024).toFixed(0) + " KB");
