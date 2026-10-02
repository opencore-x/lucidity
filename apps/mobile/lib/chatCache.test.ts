import test from 'node:test';
import assert from 'node:assert/strict';
import { accountChatCache, flushChatWrites, type ChatCacheStorage } from './chatCache';
import { accountCacheFile, blockDeletedAccountWrites } from './auth/account-deletion';

function fixture() {
  const files = new Map<string,string>();
  const io: ChatCacheStorage = {
    exists: async (path) => files.has(path),
    read: async (path) => { if (!files.has(path)) throw new Error('Missing'); return files.get(path)!; },
    write: async (path, text) => { files.set(path,text); },
    move: async (from,to) => { files.set(to,files.get(from)!); files.delete(from); },
  };
  const cache=(accountId:string,relayUrl='https://relay.test',name:'lucid-sessions'|'lucid-fleet'='lucid-sessions') => accountChatCache(io,{
    directory:'/cache/', accountId,relayUrl,name,decode:(v)=>Array.isArray(v)?v:null,
  });
  return {files,io,cache};
}
test('legacy chat files bind once across stores and never appear under a later account', async () => {
  const f=fixture();
  f.files.set('/cache/lucid-sessions.json',JSON.stringify(['private transcript']));
  f.files.set('/cache/lucid-fleet.json',JSON.stringify(['private worker']));
  const [history,workers]=await Promise.all([f.cache('alice').load(),f.cache('alice',undefined,'lucid-fleet').load()]);
  assert.deepEqual(history,['private transcript']);assert.deepEqual(workers,['private worker']);
  assert.equal(await f.cache('bob').load(),null);
  assert.equal(await f.cache('alice','http://local-relay').load(),null);
  await f.cache('bob').save(['bob reply']);
  assert.deepEqual(await f.cache('bob').load(),['bob reply']);
  assert.deepEqual(await f.cache('alice').load(),['private transcript']);
});
test('a delayed old-account write cannot overwrite the newly signed-in account', async () => {
  const f=fixture();let release!:()=>void;
  const wait=new Promise<void>(resolve=>{release=resolve});
  const write=f.io.write;
  f.io.write=async(path,text)=>{if(path.includes('alice'))await wait;await write(path,text)};
  const old=f.cache('alice').save(['old account']);
  await f.cache('bob').save(['new account']);
  release();await old;
  assert.deepEqual(await f.cache('alice').load(),['old account']);
  assert.deepEqual(await f.cache('bob').load(),['new account']);
});
test('an unreadable owner marker cannot transfer legacy history to another account', async () => {
  const f=fixture();f.files.set('/cache/lucid-chat-owner.json','corrupt');
  f.files.set('/cache/lucid-sessions.json',JSON.stringify(['private']));
  assert.equal(await f.cache('bob').load(),null);
  assert.equal(f.files.get('/cache/lucid-chat-owner.json'),'corrupt');
});
test('account deletion blocks queued chat writes and matches scoped cache files only', async () => {
  const f=fixture();const account={clerkId:'deleted-chat-account',userId:'deleted-user'};
  const pending=f.cache(account.clerkId).save(['private']);
  blockDeletedAccountWrites(account);await pending;await flushChatWrites();
  assert.equal(f.files.size,0);
  const scope=encodeURIComponent(JSON.stringify([account.clerkId,'https://relay.test']));
  for(const prefix of ['lucid-sessions','lucid-fleet','lucid-flight-recorder']){
    assert.equal(accountCacheFile(`${prefix}-${scope}.json.tmp`,account),true);
    assert.equal(accountCacheFile(`${prefix}-${encodeURIComponent('["bob","https://relay.test"]')}.json`,account),false);
  }
});
