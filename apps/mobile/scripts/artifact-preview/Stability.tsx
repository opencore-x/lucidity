import * as React from 'react';
import { Button, Text, View } from 'react-native';
import { ArtifactCards } from '../../components/code/artifact-cards';
import type { ArtifactPreview } from '../../modules/icloud-vault/src/ICloudVault.types';
import { notesBackend } from './mocks';
import { useColorScheme } from '../../hooks/useColorScheme';
import files from './files.json';

// Deliberately reconstruct receipts on each render, as transcript updates do.
export function Stability() {
  const { colorScheme } = useColorScheme();
  const [, render] = React.useReducer(value => value + 1, 0);
  const [visible, setVisible] = React.useState(true);
  const fixture = React.useMemo(() => createFixture(render), []);
  return <View style={{ flex: 1, padding: 16, gap: 8 }}>
    <Button title="Refresh receipts" onPress={render} />
    <Button title="Finish loading" onPress={() => fixture.complete(false)} />
    <Button title="Fail loading" onPress={() => fixture.complete(true)} />
    <Button title="Reset account" onPress={() => fixture.reset()} />
    <Button title="Toggle attachments" onPress={() => setVisible(value => !value)} />
    <Text>{`Lookups: ${fixture.count()}`}</Text>
    {visible ? <ArtifactCards dark={colorScheme === 'dark'} backend={fixture.backend} artifacts={[
      { ...files['Project.png'], caption: 'Attachment captions keep their space while loading, opening and retrying.' },
    ]} /> : null}
    <Text testID="attachment-following-message" style={{ color: colorScheme === 'dark' ? 'white' : 'black' }}>The next message stays here.</Text>
  </View>;
}

function createFixture(render: () => void) {
  let lookups = 0;
  const pending: { resolve: (value: ArtifactPreview) => void; reject: (error: Error) => void }[] = [];
  let change: (reason: 'files' | 'account') => void = () => {};
  const backend = {
    ...notesBackend,
    prepareArtifact: () => {
      lookups++;
      return new Promise<ArtifactPreview>((resolve, reject) => pending.push({ resolve, reject }));
    },
    presentArtifact: async () => { throw new Error('Sample opening failure. The card must keep its height.'); },
    releaseArtifact: async () => {},
    subscribe: (listener: typeof change) => { change = listener; return () => {}; },
  };
  return { backend, count: () => lookups, reset: () => change('account'),
    complete: (fail: boolean) => {
      for (const request of pending.splice(0)) {
        if (fail) request.reject(new Error('This attachment is still syncing in iCloud. Try again in a moment.'));
        else request.resolve({ uri: 'file:///synthetic', path: files['Project.png'].path });
      }
      render();
    },
  };
}
