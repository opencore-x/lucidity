import React, { useEffect, useState } from 'react';
import { Platform, SafeAreaView, Text } from 'react-native';
import * as FileSystem from 'expo-file-system/legacy';
import { PowerSyncDatabase } from '@powersync/react-native';
import { taskSyncSchema } from '../../../../apps/mobile/lib/local-sync/task-schema';
import { runAcceptance } from './acceptance';
import { originalTaskSchema, runUpgradeAcceptance } from './upgrade-acceptance';
import {
  measurePerformanceDatabase,
  seedPerformanceDatabase,
} from './performance';

async function open(account, schema = taskSyncSchema) {
  const database = new PowerSyncDatabase({
    schema,
    database: { dbFilename: `acceptance-${account}.sqlite` },
  });
  await database.init();
  await database.execute('PRAGMA synchronous = FULL');
  return database;
}

async function performanceProbe() {
  const directory = FileSystem.documentDirectory + 'isolated-performance/';
  await FileSystem.makeDirectoryAsync(directory, { intermediates: true });
  // A unique file keeps reruns isolated too. Nothing in this function connects it.
  const filename = `tasks-${Date.now()}.sqlite`;
  const openFixture = async () => {
    const database = new PowerSyncDatabase({
      schema: taskSyncSchema,
      database: {
        dbFilename: filename,
        dbLocation: decodeURI(directory.replace(/^file:\/\//, '')),
      },
    });
    await database.init();
    await database.execute('PRAGMA synchronous = FULL');
    return database;
  };
  let db = await openFixture();
  let seed;
  try {
    seed = await seedPerformanceDatabase(db);
  } finally {
    await db.close();
  }
  db = await openFixture();
  let measurements;
  try {
    measurements = await measurePerformanceDatabase(db);
  } finally {
    await db.close();
  }
  const files = {};
  for (const suffix of ['', '-wal', '-shm']) {
    const info = await FileSystem.getInfoAsync(directory + filename + suffix);
    files[filename + suffix] = info.exists ? info.size : 0;
  }
  return {
    ...seed,
    ...measurements,
    databaseFileBytesAfterClose: files,
    nativeRuntime: {
      os: Platform.OS,
      version: Platform.Version,
      hermes: !!global.HermesInternal,
    },
  };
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
      const upgrading = config.phase.startsWith('upgrade-');
      const db = await open(
        upgrading ? 'upgrade' : 'owner',
        config.phase === 'upgrade-prepare'
          ? originalTaskSchema
          : taskSyncSchema,
      );
      try {
        const result = upgrading
          ? await runUpgradeAcceptance(db, config)
          : await runAcceptance(db, () => open('other'), config);
        if (config.phase === 'recovery-restart')
          result.performance = await performanceProbe();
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
