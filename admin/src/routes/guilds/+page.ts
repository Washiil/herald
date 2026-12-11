import {redirect} from "@sveltejs/kit";
import type {Guild} from "#lib/guild.ts";
import type {PageLoad} from "./$types";
export const load:PageLoad=async ({fetch})=>{
 const r=await fetch("/api/guilds");
 if(r.status===401)redirect(307,"/login");
 if(!r.ok)throw Error("Could not load servers.");
 const guilds:Guild[]=await r.json();
 const user=(await (await fetch("/api/session")).json()).user;
 return {guilds,user};
};
