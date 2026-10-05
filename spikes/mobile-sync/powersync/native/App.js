import React, { useEffect, useState } from 'react';
import { SafeAreaView, Text } from 'react-native';
import * as FileSystem from 'expo-file-system/legacy';
import { PowerSyncDatabase } from '@powersync/react-native';
import { taskSyncSchema } from '../../../../apps/mobile/lib/local-sync/task-schema';
import { runAcceptance } from './acceptance';

async function open(account) {
  const database = new PowerSyncDatabase({
    schema: taskSyncSchema,
    database: { dbFilename: `acceptance-${account}.sqlite` },
  });
  await database.init();
  await database.execute('PRAGMA synchronous = FULL');
  return database;
}

export default function App() {
  const [state, setState] = useState('Opening native task database');
  useEffect(() => {
    (async () => {
      const config = JSON.parse(
        await FileSystem.readAsStringAsync(
          FileSystem.documentDirectory + 'sync-pilot-config.json',
        ),
      );
      const db = await open('owner');
      try {
        const result = await runAcceptance(db, () => open('other'), config);
        await FileSystem.writeAsStringAsync(
          FileSystem.documentDirectory + 'sync-pilot-native.json',
          JSON.stringify(result),
        );
        setState(
          `NATIVE_TASK_SYNC_PASS ${result.phase}\n${result.checks.join('\n')}`,
        );
      } finally {
        await db.close();
      }
    })().catch(async (error) => {
      setState(`NATIVE_TASK_SYNC_FAIL ${error.message}`);
      console.error(error);
      await FileSystem.writeAsStringAsync(
        FileSystem.documentDirectory + 'sync-pilot-native.json',
        JSON.stringify({ error: error.stack || error.message }),
      );
    });
  }, []);
  return (
    <SafeAreaView style={{ padding: 24 }}>
      <Text accessibilityLabel="native-smoke-result">{state}</Text>
      <Text>
        Production task modules. Fixture authentication and upload server.
      </Text>
    </SafeAreaView>
  );
}
