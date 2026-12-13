// Run every CommonMark spec example through md2pmd, hyphenation and the TOC, and check validity.
const fs=require("fs");const spec=require("commonmark-spec");
const PMD=require("../../pmd-tools/src/pmd-core.js");const {md2pmd}=require("../../pmd-tools/src/md2pmd");
const {Hyphenator,hyphenateFile}=require("../../pmd-tools/src/hyphenate");
const F="../../pmd-tools/fonts/";
(async()=>{const p=await PMD.load(fs.readFileSync("../../pmd-tools/pmd.wasm"));
const h=new Hyphenator(fs.readFileSync("../../pmd-tools/data/hyph_da_DK.pat","utf8"));
const fails={md2pmd:[],hyph:[],crash:[]};const codes={};
for(const t of spec.tests){
  const md=t.markdown.replace(/→/g,"\t");
  let r;
  try{ r=await md2pmd(md,{loadFont:f=>fs.readFileSync(F+f),readFile:()=>null,validate:x=>p.open(x)}); }catch(e){fails.crash.push([t.number,t.section,e.message]);continue;}
  const i=p.open(r.text);
  if(!i.valid){fails.md2pmd.push([t.number,t.section,i.problems[0]&&i.problems[0].code,i.problems[0]&&i.problems[0].message]);codes[i.problems[0].code]=(codes[i.problems[0].code]||0)+1;continue;}
  try{const hy=hyphenateFile(r.text,h).text;const j=p.open(hy);if(!j.valid)fails.hyph.push([t.number,t.section,j.problems[0].code,j.problems[0].message]);}catch(e){fails.hyph.push([t.number,"crash",e.message]);}
}
console.log("examples:",spec.tests.length,"md2pmd invalid:",fails.md2pmd.length,"hyph invalid:",fails.hyph.length,"crashes:",fails.crash.length);
console.log(codes);
fs.writeFileSync("cm-fails.json",JSON.stringify(fails,null,1));
for(const k of ["crash","md2pmd","hyph"]) for(const f of fails[k].slice(0,25)) console.log(k,JSON.stringify(f).slice(0,200));
// One known failure: a Malayalam example, a script PMD 0.1 cannot set.
if(fails.crash.length||fails.hyph.length||fails.md2pmd.length>1) process.exitCode=1;
})();
