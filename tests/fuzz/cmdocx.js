const fs=require("fs");const spec=require("commonmark-spec");
const PMD=require("../../pmd-tools/src/pmd-core.js");const {md2pmd}=require("../../pmd-tools/src/md2pmd");
const {toDocx}=require("./build/dx.cjs");const {finishPdf}=require("./build/pf.cjs");const {fieldsOf}=require("../../pmd-tools/src/collect");
const container=require("../../pmd-tools/src/container");const F="../../pmd-tools/fonts/";
(async()=>{const p=await PMD.load(fs.readFileSync("../../pmd-tools/pmd.wasm"));let ok=0,dfail=[],pfail=[],ffail=[];
for(const t of spec.tests){const md=t.markdown.replace(/→/g,"\t");
 const r=await md2pmd(md,{loadFont:f=>fs.readFileSync(F+f),readFile:()=>null,validate:x=>p.open(x)});
 if(!p.open(r.text).valid) continue;
 const json=p.json(); const doc=container.parse(r.text);
 try{await toDocx({json,meta:container.entries(container.section(doc,"meta")),style:container.section(doc,"style").lines.join("\n"),form:container.entries(container.section(doc,"form")),assets:new Map(),fonts:{}}); }catch(e){dfail.push([t.number,e.message.slice(0,100)]);}
 try{ fieldsOf(json); }catch(e){ffail.push([t.number,e.message.slice(0,100)]);}
 try{p.open(r.text);const pdf=p.pdf();await finishPdf(pdf,{meta:container.entries(container.section(doc,"meta")),labels:new Map()});}catch(e){pfail.push([t.number,e.message.slice(0,100)]);}
 ok++;}
console.log("checked",ok,"docx fails",dfail.length,"pdf fails",pfail.length,"fieldsOf fails",ffail.length);console.log(dfail.slice(0,8),pfail.slice(0,8),ffail.slice(0,5));if(dfail.length||pfail.length||ffail.length)process.exitCode=1;})();
