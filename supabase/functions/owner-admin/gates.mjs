export function ownerAllowed(user){
 return Boolean(user?.email_confirmed_at && user?.app_metadata?.role==='admin' && user.app_metadata.owner_console===true);
}
export function recentMfa(verifiedToken,subject,now=Math.floor(Date.now()/1000)){
 try{
   const raw=verifiedToken.split('.')[1].replace(/-/g,'+').replace(/_/g,'/');
   const c=JSON.parse(atob(raw.padEnd(Math.ceil(raw.length/4)*4,'=')));
   return c.sub===subject && c.aal==='aal2' && Array.isArray(c.amr)
     && c.amr.some(a=>a?.method==='totp' && Number.isInteger(a.timestamp) && a.timestamp>=now-900 && a.timestamp<=now+30);
 }catch{return false}
}
