import { Host, List, Section, Text, Button } from '@expo/ui/swift-ui';
import { disabled, font, foregroundStyle, listStyle } from '@/lib/ui/modifiers';
import { useColorScheme } from '@/hooks/useColorScheme';
import type { TaskHandoffTarget } from '@/lib/taskHandoff';
import { TaskOptionRow } from './TaskOptionRow';

export type TaskHandoffViewProps = {
  title?: string;
  loading: boolean;
  error: string | null;
  readOnly: boolean;
  ready: boolean;
  working: TaskHandoffTarget['kind'] | null;
  workerReady: boolean;
  chatIssue?: string;
  workerIssue?: string;
  repos: { id: string }[];
  repoId: string;
  onSelectRepo: (id: string) => void;
  onRetry: () => void;
  onConnect: () => void;
  onStart: (target: TaskHandoffTarget) => void;
};

export function TaskHandoffView(props: TaskHandoffViewProps) {
  const { colorScheme } = useColorScheme();
  const busy = !props.ready || !!props.working;
  return (
    <Host style={{ flex: 1 }} colorScheme={colorScheme}>
      <List modifiers={[listStyle('insetGrouped')]}>
        <Section>
          <Text modifiers={[font({ size: 22, weight: 'semibold' })]}>{props.title ?? 'Task'}</Text>
          {props.loading ? (
            <Text>Loading task…</Text>
          ) : (
            <Text>Lucid will read the task and its comments, do the work, and report back.</Text>
          )}
          {props.readOnly ? <Text>This task is read-only.</Text> : null}
          {props.error ? <Text modifiers={[foregroundStyle('#FF3B30')]}>{props.error}</Text> : null}
          {props.error ? (
            <Button
              label="Try again"
              onPress={props.onRetry}
              modifiers={[disabled(!!props.working)]}
            />
          ) : null}
        </Section>
        <Section title="With Lucid">
          <Text>Research, planning, writing, and everyday tasks.</Text>
          {props.chatIssue ? <Text>{props.chatIssue}</Text> : null}
          <Button
            label={props.working === 'lucid' ? 'Starting…' : 'Start with Lucid'}
            onPress={() => props.onStart({ kind: 'lucid' })}
            modifiers={[disabled(busy || !!props.chatIssue)]}
          />
        </Section>
        <Section title="Code in a new worker">
          <Text>
            Choose a repository. Lucid works in a separate workspace and leaves changes ready for
            review.
          </Text>
          <TaskOptionRow
            icon="folder"
            label="Repository"
            value={props.repoId || 'Choose…'}
            selection={props.repoId}
            options={props.repos.map((repo) => ({ value: repo.id, label: repo.id }))}
            readOnly={busy || !props.repos.length}
            onSelect={props.onSelectRepo}
          />
          {!props.repos.length && !props.workerIssue ? (
            <Text>No repositories available. Add one in your computer settings.</Text>
          ) : null}
          {props.workerIssue ? <Text>{props.workerIssue}</Text> : null}
          <Button
            label={props.working === 'worker' ? 'Creating worker…' : 'Start new worker'}
            onPress={() => props.onStart({ kind: 'worker', repoId: props.repoId })}
            modifiers={[
              disabled(
                busy ||
                  !props.workerReady ||
                  !!props.workerIssue ||
                  !props.repos.some((repo) => repo.id === props.repoId),
              ),
            ]}
          />
        </Section>
        {props.chatIssue || props.workerIssue || !props.repos.length ? (
          <Section>
            <Button
              label="Connect a computer"
              onPress={props.onConnect}
              modifiers={[disabled(!!props.working)]}
            />
          </Section>
        ) : null}
      </List>
    </Host>
  );
}
