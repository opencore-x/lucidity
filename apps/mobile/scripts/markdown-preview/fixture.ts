// Reproduction fixture: a long two-column reply, followed by ordinary prose.
export const areas = ['Tasks', 'Notes', 'Dashboard', 'Code', 'Journal', 'Messages', 'Teams', 'Automations'];
export const table = `| Area | What to bring to desktop |
|---|---|
| **Tasks** | Inbox, Today, Projects, Milestones, Goals; subtasks, recurrence, comments, attachments, search and filters. |
| **Notes** | Existing vault, folder browser, Markdown reading/editing, content search, attachments and import/export. |
| **Dashboard** | Deck, daily planning, habits, Focus and weekly review. |
| **Code** | Keep the existing workbench as one mode within Lucidity. |
| **Journal** | Dated entries, recordings, transcripts, corrections and search. Could sit within Notes initially. |
| **Messages** | Conversations, connections, unread indicators and attachments. |
| **Teams** | Shared projects, members/invitations, procurement and standups. |
| **Automations** | Creation, schedules, run controls, results and history. |`;
export const content = `Table rendering preview.\n\n${table}\n\nEnd of table. This paragraph must remain visible.`;
export const details = [
  '| Left | Center | Right |',
  '| :--- | :---: | ---: |',
  '| **Bold** | [Link](https://example.test) | 123 |',
  '| left\\|right | | `code` |',
].join('\n');
