const brands = {maglowt:"MaGlowt",mispazzo:"MiSpazzo",mespazzo:"MeSpazzo",lumipocket:"LumiPocket"};
const inbox = {
  maglowt:"maglowt@xboxy.shop",
  mispazzo:"mispazzo@xboxy.shop",
  mespazzo:"mespazzo@xboxy.shop",
  lumipocket:"lumipocket@xboxy.shop"
};
const origin = "https://xboxy.shop";
const reply = (data,status=200)=>Response.json(data,{status,headers:{"Cache-Control":"no-store","X-Content-Type-Options":"nosniff"}});
const valid = (v,max)=>typeof v==="string"&&v.trim()===v&&v.length>0&&v.length<=max&&!/[\x00-\x1f\x7f<>\u2028\u2029]/.test(v);
async function notify(env,row,field,to,number,text){
  if(row[field]==="inviata")return true;
  if(!env.RESEND_API_KEY || !to || Date.now()-Date.parse(row.data_utc)>23*3600000)return false;
  try{
    const response=await fetch("https://api.resend.com/emails",{
      method:"POST",signal:AbortSignal.timeout(6000),
      headers:{"Authorization":"Bearer "+env.RESEND_API_KEY,"Content-Type":"application/json","Idempotency-Key":"recesso/"+row.richiesta+"/"+field},
      body:JSON.stringify({from:"XBOXY <recessi@notifiche.xboxy.shop>",to:[to],subject:"XBOXY · Ricevuta di recesso "+number,text})
    });
    if(!response.ok||!(await response.json()).id)return false;
    const sql=field==="cliente"?"UPDATE recessi SET cliente='inviata' WHERE id=?":"UPDATE recessi SET azienda='inviata' WHERE id=?";
    await env.RECESSI.prepare(sql).bind(row.id).run();
    return true;
  }catch{return false}
}
export async function onRequest({request,env}){
  if(new URL(request.url).origin!==origin)return reply({},404);
  if(request.method!=="POST")return reply({},405);
  if(request.headers.get("Origin")!==origin)return reply({},403);
  if(!/^application\/json(?:;|$)/i.test(request.headers.get("Content-Type")||""))return reply({},415);
  if(!env.RECESSI)return reply({},503);
  let data;
  try{
    let reader=request.body.getReader(),size=0,raw="",decoder=new TextDecoder();
    while(true){let {value,done}=await reader.read();if(done)break;size+=value.length;if(size>4096){await reader.cancel();return reply({},413)}raw+=decoder.decode(value,{stream:true})}
    data=JSON.parse(raw+decoder.decode());
  }catch{return reply({},400)}
  const {name,order,email,brand,id}=data||{};
  if(!valid(name,120)||!valid(order,160)||!valid(email,254)||!/^[-a-z0-9._+%]+@[a-z0-9.-]+\.[a-z]{2,63}$/i.test(email)||typeof brand!=="string"||!Object.hasOwn(brands,brand)||typeof id!=="string"||!/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(id))return reply({},400);
  const statement="Con la presente comunico a QUINTA DIMENSIONE srls il recesso dal contratto di acquisto indicato di seguito.";
  try{
    const db=env.RECESSI;
    const time=new Date().toISOString();
    const [_,result]=await db.batch([
      db.prepare("INSERT INTO recessi(richiesta,prodotto,nome,ordine,email,data_utc,dichiarazione) SELECT ?,?,?,?,?,?,? WHERE NOT EXISTS (SELECT 1 FROM recessi WHERE richiesta=?)").bind(id,brands[brand],name,order,email,time,statement,id),
      db.prepare("SELECT * FROM recessi WHERE richiesta=?").bind(id)
    ]);
    const row=result.results[0];
    if(!row||row.nome!==name||row.email!==email||row.prodotto!==brands[brand]||row.ordine!==order)return reply({},409);
    const number="XB-R-"+String(row.id).padStart(6,"0");
    const local=new Intl.DateTimeFormat("it-IT",{dateStyle:"full",timeStyle:"long",timeZone:"Europe/Rome"}).format(new Date(row.data_utc));
    const receipt=["XBOXY | Ricevuta di recesso "+number,"QUINTA DIMENSIONE srls · P. IVA 05282450260","Via Montello 84, 31027 Spresiano (TV), Italia","Trasmissione registrata il "+local,"UTC: "+row.data_utc,"",row.dichiarazione,"Prodotto: "+row.prodotto,"Nome e cognome: "+row.nome,"Ordine o transazione: "+row.ordine,"Email: "+row.email,"","La ricezione della dichiarazione non attesta l’avvenuto rimborso."].join("\n");
    let sent=false;
    if(env.RESEND_API_KEY)try{
      const recent=await db.prepare("SELECT COUNT(*) AS n FROM recessi WHERE email=? COLLATE NOCASE AND data_utc>=?").bind(email,new Date(Date.now()-3600000).toISOString()).first();
      const results=await Promise.all([recent.n<=4&&notify(env,row,"cliente",email,number,receipt),notify(env,row,"azienda",inbox[brand],number,receipt)]);
      sent=!!results[0];
    }catch{}
    return reply({number,receipt,sent});
  }catch{return reply({},503)}
}