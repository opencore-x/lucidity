/** A slash command occupies the entire message. Filesystem paths remain ordinary text. */
export function parseAgentCommand(
  text: string,
): { name: string; arguments: string } | undefined {
  const match = /^\/([a-z][a-z0-9-]*)(?:\s+([\s\S]*))?$/i.exec(text.trim());
  if (!match) return undefined;
  return { name: match[1]!.toLowerCase(), arguments: match[2]?.trim() ?? '' };
}

export interface AgentCommandOption {
  name: string;
  description: string;
  argumentHint: string;
  aliases?: string[];
  clearsContext?: boolean;
}

export function findAgentCommand(commands: AgentCommandOption[], name: string) {
  return commands.find(
    (command) => command.name === name || command.aliases?.includes(name),
  );
}
