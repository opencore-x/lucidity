import React, { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import * as FileSystem from 'expo-file-system/legacy';
import { Database, Model, appSchema, tableSchema } from '@nozbe/watermelondb';
import SQLiteAdapter from '@nozbe/watermelondb/adapters/sqlite';
class Probe extends Model { static table = 'probes'; }
const adapter = new SQLiteAdapter({
  dbName: 'watermelon-native-owner', jsi: false,
  schema: appSchema({ version: 1, tables: [tableSchema({ name: 'probes', columns: [{ name: 'value', type: 'string' }] })] }),
});
const database = new Database({ adapter, modelClasses: [Probe] });
let smoke;
async function run() {
  const collection = database.get('probes');
  const existing = await collection.query().fetch();
  if (existing.length) {
    if (existing[0]._raw.value !== 'durable') throw new Error('Wrong persisted value');
    return { restored: true, markerId: existing[0].id };
  }
  await database.write(() => collection.create(record => record._setRaw('value', 'durable')));
  const saved = await collection.query().fetch();
  if (saved.length !== 1 || saved[0]._raw.value !== 'durable') throw new Error('Read did not match committed write');
  return { restored: false, markerId: saved[0].id };
}
export default function App() {
  const [status, setStatus] = useState('Opening actual SQLite');
  useEffect(() => {
    smoke ||= run();
    smoke.then(async result => { await FileSystem.writeAsStringAsync(FileSystem.documentDirectory + 'sync-pilot-native.json', JSON.stringify(result)); const message = `NATIVE_SQLITE_PASS ${JSON.stringify(result)}`; console.log(message); setStatus(message); }).catch(error => { const message = `NATIVE_SQLITE_FAIL: ${error.message}`; console.error(message); setStatus(message); });
  }, []);
  return <View style={{ flex: 1, justifyContent: 'center', padding: 24 }}><Text accessibilityLabel={status}>{status}</Text><Text>WatermelonDB 0.28.0, asynchronous SQLite adapter</Text></View>;
}
