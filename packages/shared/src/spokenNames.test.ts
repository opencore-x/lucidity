import assert from 'node:assert/strict';
import test from 'node:test';
import { repairNames, soundKey } from './spokenNames.js';

const names = ['Neucleosoft', 'OpenCore', 'Finance 💵', 'Goa trip', 'Pinecone', 'Lucidity', 'Chores', 'Pharmacy'];
const fix = (text: string) => repairNames(text, names).text;

test('a misheard name is put back, with the words around it left as they were', () => {
  assert.equal(soundKey('nucleus of'), 'nklsf');
  assert.equal(soundKey('Neucleosoft'), 'nklsft');
  assert.equal(fix('open nucleus of procurement'), 'open Neucleosoft procurement');
  assert.equal(fix('Show me the nucleus of project.'), 'Show me the Neucleosoft project.');
  assert.equal(fix('add call the client to nucleus soft'), 'add call the client to Neucleosoft');
  assert.equal(
    repairNames('open nucleus of procurement', ['Neucleosoft', 'neucleosoft/Procurement']).text,
    'open neucleosoft Procurement',
    'the longer name that fits'
  );
  assert.equal(fix('go to vacation in go'), 'go to vacation in go', 'not a name here');
  assert.equal(repairNames('go to vacation in go', ['Vacation in goa']).text, 'go to Vacation in goa');
  assert.deepEqual(repairNames('open nucleus of', names).repaired, [{ heard: 'nucleus of', name: 'Neucleosoft' }]);
});

test('anything that is not certainly a name stays as heard', () => {
  for (const said of [
    'buy milk tomorrow',
    'open projects',
    'open Neucleosoft',
    'open cone', // a command word never starts a name
    'call the pharmacist', // Pharmacy is too short to guess at
    'do the chores',
    'open the lucid city project', // Lucidity has four sounds: too few
    'open notes and add a task to finance',
    // Said to Fast mode on 2026-09-25, against the real names.
    'Open voice setting',
    'Open vacation in Goa',
    'Add go to the railway station at 6 PM on Sunday',
    'check the new shopping list',
    'open neucleosoft K5',
  ]) assert.equal(repairNames(said, [...names, 'Vacation in goa', 'Railway station', 'Shopping List', 'neucleosoft/K5']).text, said, said);
  assert.equal(repairNames('open nucleus of', []).text, 'open nucleus of');
});

test('a run that sounds like two names is left alone', () => {
  assert.equal(repairNames('open nucleus of', ['Neucleosoft', 'Nucleosoft']).text, 'open nucleus of');
});
