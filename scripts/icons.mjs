// Makes the Mac .icns and Windows .ico from assets/icon-1024.png and puts the
// icon into the Windows program. Run after `neu build`.
import fs from "fs";
import path from "path";
import { createRequire } from "module";
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const require = createRequire(path.join(root, "pmd-desktop", "package.json"));
const p2i = require("png2icons");
const ResEdit = await import(path.join(root, "pmd-desktop/node_modules/resedit/dist/index.js"));

const png = fs.readFileSync(path.join(root, "assets/icon-1024.png"));
fs.mkdirSync(path.join(root, "out/icons"), { recursive: true });
fs.writeFileSync(path.join(root, "out/icons/PMDStudio.icns"), p2i.createICNS(png, p2i.BICUBIC2, 0));
const ico = p2i.createICO(png, p2i.BICUBIC2, 0, true, true);
fs.writeFileSync(path.join(root, "out/icons/pmd-studio.ico"), ico);

const exePath = path.join(root, "pmd-desktop/dist/pmd-studio/pmd-studio-win_x64.exe");
const exe = ResEdit.NtExecutable.from(fs.readFileSync(exePath), { ignoreCert: true });
const res = ResEdit.NtExecutableResource.from(exe);
const groups = ResEdit.Resource.IconGroupEntry.fromEntries(res.entries);
const id = groups.length ? groups[0].id : 1, lang = groups.length ? groups[0].lang : 1033;
ResEdit.Resource.IconGroupEntry.replaceIconsForResource(res.entries, id, lang, ResEdit.Data.IconFile.from(ico).icons.map((i) => i.data));
// Version and author in the program's properties (Properties → Details).
const version = (process.env.VERSION || fs.readFileSync(path.join(root, "VERSION"), "utf8")).trim();
const [ma, mi, pa] = (version.split(/[.-]/).map(Number).concat([0, 0, 0])).slice(0, 3);
const vi = ResEdit.Resource.VersionInfo.fromEntries(res.entries)[0] || ResEdit.Resource.VersionInfo.createEmpty();
vi.setFileVersion(ma, mi, pa, 0, 1033);
vi.setProductVersion(ma, mi, pa, 0, 1033);
vi.setStringValues({ lang: 1033, codepage: 1200 }, {
  FileDescription: "PMD Studio", ProductName: "PMD Studio", CompanyName: "Rasmus Paasch (@rpaasch)",
  LegalCopyright: "© 2026 Rasmus Paasch (@rpaasch) · MIT", OriginalFilename: "PMD Studio.exe",
  InternalName: "pmd-studio", FileVersion: version, ProductVersion: version,
  Comments: "https://github.com/rpaasch/pmd-studio",
});
vi.outputToResourceEntries(res.entries);
res.outputResource(exe);
fs.writeFileSync(exePath, Buffer.from(exe.generate()));
console.log("icons: icns, ico, and the Windows program's icon");
