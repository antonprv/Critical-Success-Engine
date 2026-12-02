// Created by Anton Piruev in 2026.
// Any direct commercial use of derivative work is strictly prohibited.

import { createServer, type RequestListener } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, it } from "vitest";
import { ReadScriptCatalog } from "../Source/Main/ProjectScriptCatalogStatus";

const Entry = {
	Name: "CNew", File: "/game/Source/New.ts", Path: "Source/New.ts",
	Export: "CNew", Module: "Game", Text: "export class CNew extends CComponent {}",
	DisplayName: "New Component", ScriptAliases: ["NewAlias"],
	bRequiresTransform: false, bOwnsPhysicsBody: true, RenderOwnership: "Mesh Renderer",
};
const Ready = { state: "ready", revision: 2, completed: 2, successful: 2, error: null, entries: [Entry] };
async function WithServer(listener: RequestListener, test: (url: string) => Promise<void>): Promise<void> {
	const server = createServer(listener);
	try {
		await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
		await test("http://127.0.0.1:" + (server.address() as AddressInfo).port + "/");
	} finally { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); }
}
async function Read(value: unknown): Promise<unknown> {
	let result: unknown;
	await WithServer((request, response) => {
		expect(request.url).toBe("/__cse/script-catalog");
		expect(request.method).toBe("GET");
		response.setHeader("Content-Type", "application/json");
		response.end(JSON.stringify(value));
	}, async url => { result = await ReadScriptCatalog(url); });
	return result;
}
it.each([
	Ready,
	{ ...Ready, state: "building", revision: 3 },
	{ ...Ready, state: "failed", revision: 3, completed: 3, error: "invalid field" },
	{ state: "building", revision: 1, completed: 0, successful: 0, error: null, entries: [] },
	{ state: "failed", revision: 1, completed: 1, successful: 0, error: "", entries: [] },
	{ ...Ready, entries: [] },
])("returns a validated complete last-good snapshot (%j)", async status => {
	expect(await Read(status)).toEqual(status);
});
it("copies only recognized metadata properties", async () => {
	expect(await Read({ ...Ready, extra: true, entries: [{ ...Entry, Extra: "ignored" }] })).toEqual(Ready);
});
it.each([
	null, 7, {...Ready, state:"unknown"}, {...Ready, revision:0}, {...Ready, revision:1.5},
	{...Ready, completed:-1}, {...Ready, successful:3}, {...Ready, completed:3},
	{...Ready, revision:3}, {...Ready, successful:1}, {...Ready, error:"unexpected"},
	{...Ready, state:"building"}, {...Ready,state:"building",revision:3,error:"unexpected"},
	{...Ready, state:"failed"}, {...Ready,state:"failed",revision:3,completed:3,error:null},
	{...Ready,state:"failed",revision:3,completed:3,error:"x".repeat(4097)},
	{...Ready,state:"failed",successful:0,error:"first error"},
	{...Ready,entries:null}, {...Ready,entries:[null]}, {...Ready,entries:[1]},
	{...Ready,entries:[{...Entry,Name:""}]}, {...Ready,entries:[{...Entry,File:1}]},
	{...Ready,entries:[{...Entry,Path:""}]}, {...Ready,entries:[{...Entry,DisplayName:""}]},
	{...Ready,entries:[{...Entry,ScriptAliases:[""]}]},
	{...Ready,entries:[{...Entry,ScriptAliases:["Alias","Alias"]}]},
	{...Ready,entries:[{...Entry,bRequiresTransform:true}]},
	{...Ready,entries:[{...Entry,bOwnsPhysicsBody:false}]},
	{...Ready,entries:[{...Entry,RenderOwnership:"Unknown"}]},
	{...Ready,entries:[{...Entry,Export:""}]}, {...Ready,entries:[{...Entry,Module:""}]},
	{...Ready,entries:[{...Entry,Text:false}]}, {...Ready,entries:[Entry,Entry]},
])("rejects malformed or inconsistent metadata (%j)", async status => {
	await expect(Read(status)).rejects.toThrow("invalid");
});
it("rejects oversized metadata instead of publishing a partial catalog", async () => {
	await WithServer((_request,response)=>{
		response.setHeader("Content-Type","application/json");
		response.end(JSON.stringify({...Ready,entries:[{...Entry,Text:"x".repeat(4*1024*1024)}]}));
	}, async url=>{await expect(ReadScriptCatalog(url)).rejects.toThrow("too large");});
});
it("does not follow a catalog redirect", async () => {
	let requests = 0;
	await WithServer((_request,response)=>{requests++;response.writeHead(302,{Location:"/elsewhere"}).end();},
		async url=>{await expect(ReadScriptCatalog(url)).rejects.toThrow();});
	expect(requests).toBe(1);
});
