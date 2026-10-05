import * as React from 'react';
import {
  Host,
  Column,
  LazyColumn,
  Text as NativeText,
  Button,
  OutlinedButton,
  DropdownMenu,
  DropdownMenuItem,
} from '@expo/ui/jetpack-compose';
import { fillMaxWidth, padding } from '@expo/ui/jetpack-compose/modifiers';
import { useColorScheme } from '@/hooks/useColorScheme';
import { HOST_SEED, SURFACES } from '@/lib/androidTheme';
import { FONTS } from '@/lib/fonts';
import type { TaskHandoffViewProps } from './TaskHandoffView';
export type { TaskHandoffViewProps } from './TaskHandoffView';

function Text(props: React.ComponentProps<typeof NativeText>) {
  const { colorScheme } = useColorScheme();
  return <NativeText color={SURFACES[colorScheme].foreground} {...props} />;
}

export function TaskHandoffView(props: TaskHandoffViewProps) {
  const { colorScheme } = useColorScheme();
  const colors = SURFACES[colorScheme];
  const [expanded, setExpanded] = React.useState(false);
  const busy = !props.ready || !!props.working;
  const chatDisabled = busy || !!props.chatIssue;
  const workerDisabled =
    busy ||
    !props.workerReady ||
    !!props.workerIssue ||
    !props.repos.some((repo) => repo.id === props.repoId);
  const buttonColors = {
    containerColor: colors.foreground,
    contentColor: colors.background,
    disabledContainerColor: colors.card,
    disabledContentColor: colors.muted,
  };
  const textStyle = { fontFamily: FONTS.regular, fontSize: 17, lineHeight: 25 };
  return (
    <Host
      style={{ flex: 1, backgroundColor: colors.background }}
      colorScheme={colorScheme}
      seedColor={HOST_SEED}
    >
      <LazyColumn
        contentPadding={{ start: 20, end: 20, top: 24, bottom: 120 }}
        verticalArrangement={{ spacedBy: 24 }}
      >
        <Column verticalArrangement={{ spacedBy: 12 }} modifiers={[fillMaxWidth()]}>
          <Text style={{ fontFamily: FONTS.semibold, fontSize: 22 }}>{props.title ?? 'Task'}</Text>
          <Text style={textStyle}>
            {props.loading
              ? 'Loading task…'
              : 'Lucid will read the task and its comments, do the work, and report back.'}
          </Text>
          {props.readOnly ? <Text style={textStyle}>This task is read-only.</Text> : null}
          {props.error ? (
            <Text color="#D93025" style={textStyle}>
              {props.error}
            </Text>
          ) : null}
          {props.error ? (
            <OutlinedButton onClick={props.onRetry} enabled={!props.working}>
              <Text style={textStyle}>Try again</Text>
            </OutlinedButton>
          ) : null}
        </Column>
        <Column verticalArrangement={{ spacedBy: 12 }} modifiers={[fillMaxWidth()]}>
          <Text style={{ ...textStyle, fontFamily: FONTS.semibold }}>With Lucid</Text>
          <Text style={textStyle}>Research, planning, writing, and everyday tasks.</Text>
          {props.chatIssue ? <Text style={textStyle}>{props.chatIssue}</Text> : null}
          <Button
            colors={buttonColors}
            enabled={!chatDisabled}
            onClick={() => props.onStart({ kind: 'lucid' })}
          >
            <Text color={chatDisabled ? colors.muted : colors.background} style={textStyle}>
              {props.working === 'lucid' ? 'Starting…' : 'Start with Lucid'}
            </Text>
          </Button>
        </Column>
        <Column verticalArrangement={{ spacedBy: 12 }} modifiers={[fillMaxWidth()]}>
          <Text style={{ ...textStyle, fontFamily: FONTS.semibold }}>Code in a new worker</Text>
          <Text style={textStyle}>
            Choose a repository. Lucid works in a separate workspace and leaves changes ready for
            review.
          </Text>
          <DropdownMenu expanded={expanded} onDismissRequest={() => setExpanded(false)}>
            <DropdownMenu.Trigger>
              <OutlinedButton
                enabled={!busy && !!props.repos.length}
                onClick={() => setExpanded(true)}
              >
                <Text style={textStyle}>{props.repoId || 'Choose a repository'}</Text>
              </OutlinedButton>
            </DropdownMenu.Trigger>
            <DropdownMenu.Items>
              {props.repos.map((repo) => (
                <DropdownMenuItem
                  key={repo.id}
                  onClick={() => {
                    setExpanded(false);
                    props.onSelectRepo(repo.id);
                  }}
                >
                  <DropdownMenuItem.Text>
                    <Text style={textStyle}>{repo.id}</Text>
                  </DropdownMenuItem.Text>
                </DropdownMenuItem>
              ))}
            </DropdownMenu.Items>
          </DropdownMenu>
          {!props.repos.length && !props.workerIssue ? (
            <Text style={textStyle}>
              No repositories available. Add one in your computer settings.
            </Text>
          ) : null}
          {props.workerIssue ? <Text style={textStyle}>{props.workerIssue}</Text> : null}
          <Button
            colors={buttonColors}
            enabled={!workerDisabled}
            onClick={() => props.onStart({ kind: 'worker', repoId: props.repoId })}
          >
            <Text color={workerDisabled ? colors.muted : colors.background} style={textStyle}>
              {props.working === 'worker' ? 'Creating worker…' : 'Start new worker'}
            </Text>
          </Button>
        </Column>
        {props.chatIssue || props.workerIssue || !props.repos.length ? (
          <OutlinedButton
            enabled={!props.working}
            onClick={props.onConnect}
            modifiers={[padding(0, 8, 0, 8)]}
          >
            <Text style={textStyle}>Connect a computer</Text>
          </OutlinedButton>
        ) : null}
      </LazyColumn>
    </Host>
  );
}
