import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const source=fs.readFileSync(new URL('./app.js',import.meta.url),'utf8');
test('actual publication watcher never subscribes for teachers',()=>{
 const fn=source.slice(source.indexOf('function startPublicationWatch()'),source.indexOf('\nfunction updateNoticeBadge'));
 for(const role of ['staff','author','student']){
  let watched=false;
  vm.runInNewContext(fn+';startPublicationWatch();',{stopPublicationWatch:null,auth:{currentUser:{uid:'teacher'}},profile:{role},watchPendingPublications:()=>{watched=true;}});
  assert.equal(watched,false);
 }
});
test('Web Push is displayed independently of an open page and routes only into Univ',async()=>{
 const handlers={},shown=[];
 vm.runInNewContext(fs.readFileSync(new URL('./sw.js',import.meta.url),'utf8'),{URL,self:{location:{href:'https://doko2517027-bit.github.io/CareMateUniv/sw.js',origin:'https://doko2517027-bit.github.io'},registration:{showNotification:async(...args)=>shown.push(args)},addEventListener:(type,fn)=>handlers[type]=fn}});
 let task;
 handlers.push({data:{json:()=>({title:'Test',url:'https://doko2517027-bit.github.io/CareMateUniv/?page=notices'})},waitUntil:value=>task=value});await task;
 assert.equal(shown.length,1);
 handlers.push({data:{json:()=>({url:'https://evil.test/'})},waitUntil:()=>{throw Error('unexpected');}});
 assert.equal(shown.length,1);
});
