<script lang="ts">
 import {onMount} from "svelte";
 import {useQueryClient} from "@tanstack/svelte-query";
 import {logout} from "#lib/session.ts";
 import BrandMark from "#lib/components/brand-mark.svelte";
 import type {PageProps} from "./$types";
 let {data}:PageProps=$props();
 const client=useQueryClient();
 onMount(()=>{if(data.guilds.length===1&&data.guilds[0].online&&!location.search)location.replace("/guilds/"+data.guilds[0].id+"/overview")});
 async function restart(id:string){
 const r=await fetch("/api/guilds/"+id+"/restart",{method:"POST",headers:{"content-type":"application/json"},body:"{}"});
 if(r.ok)location.reload();
 }
</script>
<svelte:head><title>Servers · Herald</title></svelte:head>
<main class="mx-auto max-w-lg px-6 pt-[12vh]">
 <div class="mb-7 flex items-center gap-3 font-semibold"><BrandMark class="size-8 rounded-lg"/> Herald</div>
 <h1 class="mb-6 text-2xl font-semibold tracking-tight">Choose a server</h1>
 {#each data.guilds as guild (guild.id)}
 <div class="mb-3 flex items-center gap-3 rounded-xl border bg-card p-4">
 <a class="min-w-0 flex-1 hover:underline" href={guild.online?"/guilds/"+guild.id+"/overview":undefined} data-sveltekit-reload>
 <strong class="block truncate">{guild.name}</strong>
 <span class="text-xs text-muted-foreground">{guild.online?"Online":"Unavailable"} · {guild.id}</span></a>
 {#if data.user.role==="monarch"}<button class="text-xs text-muted-foreground hover:text-foreground" onclick={()=>restart(guild.id)}>Restart</button>{/if}
 </div>
 {:else}
 <p class="text-muted-foreground">You don’t have access to any servers. You need an appointment and current Discord membership.</p>
 {/each}
 <button class="mt-5 text-sm text-muted-foreground hover:text-foreground" onclick={()=>logout(client)}>Sign out</button>
</main>
