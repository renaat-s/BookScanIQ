// Checks which attachments are read and how amounts are compared. No network. Usage: node attachments.cjs
const fs=require("fs"),path=require("path"),js=(f)=>fs.readFileSync(path.join(__dirname,"..",f),"utf8").replace(/\r\n/g,"\n");let failed=0;
// attachment choice, directly
const pick=(parts,html="")=>{const p={headers:[{name:"Subject",value:"s"}],parts:[{mimeType:"text/html",body:{data:Buffer.from(html).toString("base64url")}},...parts]};
 return new Function("$","$input",js("worker-attachments.js"))(()=>({first:()=>({json:{user_token:"g"}})}),{all:()=>[{json:{id:"m",payload:p}}]}).map(r=>r.json.fileName)};
const a=(filename,size,cid,mimeType="image/png")=>({filename,mimeType,headers:cid?[{name:"Content-Id",value:`<${cid}>`}]:[],body:{attachmentId:"x"+filename,size}});
const eq=(n,g,w)=>{const good=JSON.stringify(g)===JSON.stringify(w);if(!good)failed++;console.log(good?"PASS":"FAIL",n,JSON.stringify(g));};
eq("large pasted receipt photo kept",pick([a("image001.png",90000,"c")],'<img src="cid:c">'),["image001.png"]);
eq("small pasted picture skipped, email read",pick([a("image001.png",20000,"c")],'<img src="cid:c">'),[null]);
eq("pasted picture skipped beside a PDF",pick([a("image001.png",90000,"c"),a("x.PDF",5000,null,"application/pdf")],'<img src="cid:c">'),["x.PDF"]);
eq("small file named receipt kept",pick([a("receipt.png",3000)]),["receipt.png"]);
eq("unnamed PDF kept",pick([a("",5000,null,"application/pdf")]),["Document.pdf"]);
eq("nested forwarded mail",pick([{mimeType:"message/rfc822",filename:"fwd.eml",body:{attachmentId:"e"},parts:[a("i.pdf",5000,null,"application/pdf")]}]),["i.pdf"]);
eq("Word file ignored, email read",pick([a("x.docx",50000,null,"application/msword")]),[null]);
eq("failed download answer does not crash",new Function("$","$input",js("worker-attachments.js"))(()=>({first:()=>({json:{}})}),{all:()=>[{json:{error:"x"}}]}).length,1);
// amounts
const amt=eval("("+js("worker-packaging.js").match(/const amount = ([\s\S]*?\n\});/)[1]+")");
for(const [s,w] of [["£1,200.00",1200],["1.234,56 EUR",1234.56],["$12.96 USD",12.96],["¥1,200",1200],["12,50",12.5],["£18",18],["",null],[null,null],["0.00",null]])eq("amount "+s,amt(s),w);
console.log(failed?`${failed} FAILED`:"ALL PASSED");process.exit(failed?1:0);
