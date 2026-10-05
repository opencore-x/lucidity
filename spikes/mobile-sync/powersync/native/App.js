import React, { useEffect, useState } from 'react';
import { Button, SafeAreaView, Text } from 'react-native';
import * as FileSystem from 'expo-file-system/legacy';
import { PowerSyncDatabase, Schema, Table, column } from '@powersync/react-native';

const schema = new Schema({ tasks: new Table({ title: column.text, completed: column.integer }) });
const db = new PowerSyncDatabase({ schema, database: { dbFilename: 'pilot-local-owner.sqlite' } });

export default function App() {
  const [state, setState] = useState('Opening native SQLite');
  const [count, setCount] = useState(0);
  async function refresh() {
    const row = await db.get('SELECT count(*) AS n FROM tasks');
    setCount(row.n);
    const queue = await db.getCrudBatch();
    setState(`NATIVE_SQLITE_PASS rows=${row.n} pending=${queue?.crud.length ?? 0}`);
  }
  useEffect(() => {
    (async () => {
      await db.init();
      const row = await db.getOptional('SELECT id FROM tasks WHERE id = ?', ['native-smoke']);
      if (!row) await db.execute('INSERT INTO tasks(id,title,completed) VALUES(?,?,?)', ['native-smoke', 'Durable offline task', 0]);
      await refresh();
      const result = { restored: Boolean(row), markerId: 'native-smoke', rows: (await db.get('SELECT count(*) AS n FROM tasks')).n };
      await FileSystem.writeAsStringAsync(FileSystem.documentDirectory + 'sync-pilot-native.json', JSON.stringify(result));
      console.log('NATIVE_SQLITE_PASS ' + JSON.stringify(result));
    })().catch(error => { setState(`NATIVE_SQLITE_FAIL ${error.message}`); console.error('NATIVE_SQLITE_FAIL ' + error.message); });
  }, []);
  return <SafeAreaView style={{ padding: 24 }}>
    <Text accessibilityLabel="native-smoke-result">{state}</Text>
    <Text>{count} saved tasks. Force quit and relaunch to inspect durability.</Text>
    <Button title="Add offline task" onPress={() => db.execute('INSERT INTO tasks(id,title,completed) VALUES(uuid(),?,0)', ['Saved offline']).then(refresh).catch(e => setState(e.message))} />
  </SafeAreaView>;
}
