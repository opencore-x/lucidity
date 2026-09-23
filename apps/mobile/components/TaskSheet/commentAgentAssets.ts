// Both platforms use these bundled assets; no remote logo requests.
const claude = require('@/assets/images/claude-logo.png');
const codexDark = require('@/assets/icons/agents/codex-white.png');
const codexLight = require('@/assets/icons/agents/codex-black.png');

export function commentAgentAsset(
  provider: 'claude' | 'codex' | null,
  dark: boolean,
): number | null {
  if (provider === 'claude') return claude;
  if (provider === 'codex') return dark ? codexDark : codexLight;
  return null;
}
