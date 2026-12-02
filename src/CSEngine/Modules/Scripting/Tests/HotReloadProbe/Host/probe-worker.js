// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { dotnet } from "./_framework/dotnet.js";
const get = async name => {
  const response = await fetch("./deltas/"+name);
  if (!response.ok) throw Error("missing "+name);
  const bytes = new Uint8Array(await response.arrayBuffer());
  return btoa(String.fromCharCode(...bytes));
};
try {
 const runtime = await dotnet.withEnvironmentVariable("DOTNET_MODIFIABLE_ASSEMBLIES", "debug").withResourceLoader((type,name,url) => url.endsWith(".wasm") ? (async()=>{
    const r=await fetch(url+".gz"); if(!r.ok) return fetch(url);
    return new Response(r.body.pipeThrough(new DecompressionStream("gzip")), {headers:{"Content-Type":"application/wasm"}});
 })():undefined).create();
 const exports=await runtime.getAssemblyExports("CseHotReloadHost");
 const host=exports.ProbeHost;
 const supported=host.Supported();
 if(!supported) throw Error("MetadataUpdater.IsSupported=false");
 host.Load(await get("baseline.dll"));
 const result=[host.Step(),host.Step()];
 for(const revision of [1,2]){
    host.Apply(await get(revision+".metadata"),await get(revision+".il"),await get(revision+".pdb"));
    result.push(host.Step(),host.Step());
 }
 postMessage({supported,result});
} catch(error){ postMessage({error:String(error),stack:error.stack}); }
