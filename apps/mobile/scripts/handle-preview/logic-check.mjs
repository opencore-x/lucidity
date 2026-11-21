import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { build } = createRequire(require.resolve('tsx/package.json'))('esbuild');
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../..', import.meta.url));
const directory = await mkdtemp(path.join(root, '.handle-check-'));
try {
  const out = path.join(directory, 'probe.mjs');
  await build({ stdin: { contents: `export { useHandlePicker, useHandleOffer } from './components/handle-prompt/useHandlePicker'; export { useHandlePromptStore } from './stores/handlePromptStore';`, resolveDir: root },
    outfile: out, bundle: true, platform: 'node', format: 'esm', packages: 'external',
    plugins: [{ name: 'synthetic-account', setup(b) {
      b.onResolve({ filter: /^(react-native|expo-secure-store|@\/api\/social|@\/stores\/navPrefsStore)$/ }, args => ({ path: args.path, namespace: 'fixture' }));
      b.onLoad({ filter: /.*/, namespace: 'fixture' }, args => ({ loader: 'js', contents:
        args.path === 'react-native' ? `export const AppState = {addEventListener:(_,fn)=>{globalThis.onActive=fn;return {remove(){}}}};`
        : args.path === 'expo-secure-store' ? `export const getItemAsync=async()=>null,setItemAsync=async()=>{},deleteItemAsync=async()=>{};`
        : args.path.includes('navPrefs') ? `export const useNavPrefsStore=fn=>fn({hasHydrated:true,hasOnboarded:true});`
        : `export const handlesApi={available:h=>globalThis.handleApi.available(h),claim:h=>globalThis.handleApi.claim(h)}; export const meApi={get:()=>globalThis.handleApi.me()};` }));
    } }] });
  const React = await import('react');
  const { act, create } = await import('react-test-renderer');
  const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query');
  const { useHandlePicker, useHandleOffer, useHandlePromptStore: store } = await import(pathToFileURL(out));
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  let unavailable = false;
  let person = { id: 'alice', name: 'Alice Smith', handle: null }, release, lose = false, claims = 0;
  globalThis.handleApi = {
    me: async () => person,
    available: async handle => { if (unavailable) throw Error('Offline'); if (handle === 'slowname') await new Promise(resolve => release = resolve); return { available: handle !== 'taken', handle }; },
    claim: async handle => { claims++; if (lose) throw Error('That handle was just taken'); person = {...person, handle}; return person; },
  };
  let picker, rootView;
  const client = new QueryClient({defaultOptions:{queries:{retry:false,gcTime:0}}});
  client.setQueryData(['me'], person);
  function Probe() { useHandleOffer(); picker = useHandlePicker(); return null; }
  await act(async () => { rootView = create(React.createElement(QueryClientProvider,{client},React.createElement(Probe))); });
  const wait = async (ms=500) => act(async()=>{await new Promise(resolve=>setTimeout(resolve,ms));});
  await act(async()=>{store.getState().open();}); await wait(); await wait(30);
  assert.equal(picker.raw, 'alice'); assert.equal(picker.canSave, true);
  await act(async()=>{picker.onChangeText('slowname');}); await wait();
  await act(async()=>{picker.onChangeText('a'); release();}); await wait(30);
  assert.equal(picker.canSave, false); assert.match(picker.hint.text, /3–20/);
  await act(async()=>{picker.onChangeText('taken');}); await wait(); await wait(30);
  assert.equal(picker.canSave, false);
  await act(async()=>{picker.onChangeText('alice_new');}); await wait(); await wait(30);
  unavailable=true;
  await act(async()=>{picker.onChangeText('network_test');}); await wait(); await wait(30);
  assert.equal(picker.canSave,false); assert.equal(picker.availabilityError,true);
  assert.match(picker.hint.text,/Could not check/);
  unavailable=false; await act(async()=>{picker.retryAvailability();}); await wait(30);
  assert.equal(picker.canSave,true);
  await act(async()=>{picker.onChangeText('alice_new');}); await wait(); await wait(30);
  lose=true; await act(async()=>{await picker.save();});
  assert.equal(picker.raw,'alice_new'); assert.match(picker.hint.text,/just taken/);
  lose=false; await act(async()=>{await picker.save();});
  assert.equal(client.getQueryData(['me']).handle,'alice_new');
  assert.equal(store.getState().isPresented,false);
  // The account-keyed tree unmounts before a new account is rendered.
  await act(async()=>rootView.unmount()); client.clear();
  store.getState().activate('alice'); store.getState().open(); store.getState().close(true);
  assert.equal(store.getState().dismissCount,1);
  store.getState().activate('bob'); assert.equal(store.getState().dismissCount,0); assert.equal(store.getState().isPresented,false);
  store.getState().activate('alice'); assert.equal(store.getState().dismissCount,1);
  store.getState().activate(null); assert.equal(store.getState().accountId,null);
  assert.equal(claims,2);
  person={id:'bob', name:'Bob Smith', handle:null};
  const second = new QueryClient({defaultOptions:{queries:{retry:false,gcTime:0}}}); second.setQueryData(['me'],person);
  await act(async()=>{ rootView=create(React.createElement(QueryClientProvider,{client:second},React.createElement(Probe))); });
  await act(async()=>{store.getState().open();}); await wait(); await wait(30);
  assert.equal(store.getState().isPresented,true);
  person={...person,handle:'bob_phone'};
  await act(async()=>{globalThis.onActive('active');}); await wait(30);
  assert.equal(store.getState().isPresented,false,'a handle claimed elsewhere dismisses the picker on foreground');
  await act(async()=>rootView.unmount()); second.clear();
  console.log('PASS: mobile suggestions, stale availability, invalid/taken names, conflict retry, saved identity and account-scoped dismissal.');
} finally { await rm(directory,{recursive:true,force:true}); }
