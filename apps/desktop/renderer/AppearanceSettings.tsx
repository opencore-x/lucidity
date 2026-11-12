import { CodeBlock } from './CodeBlock';
import { useCodeTheme } from './CodeTheme';
import { codeThemeNames, type CodeTheme } from './codeThemes';
import { useInterfaceFont, type InterfaceFont } from './InterfaceFont';
import { SettingRow } from './settingsUi';
import { useAuroraPreferences } from './AuroraPreferences';

const auroras = [
  ['work', 'Coding and thinking', 'Green aurora while Lucid is working.'],
  ['create', 'Worktree creation', 'Gold aurora while a worktree is being prepared.'],
  ['archive', 'Worktree removal', 'Red aurora while a worktree is being archived or deleted.'],
] as const;

const preview = '// Pick up where you left off.\nconst greeting = "Hello, Lucidity";\nexport function resume(attempt = 1) {\n  return { greeting, attempt };\n}';

export function AppearanceSettings() {
  const { theme, setTheme } = useCodeTheme();
  const { font, setFont } = useInterfaceFont();
  const { preferences, setEnabled } = useAuroraPreferences();
  return <>
    <SettingRow label="Interface font" htmlFor="interface-font" description="Used across Code, Tasks and Notes. Code and terminals keep Geist Mono.">
      <select id="interface-font" value={font} onChange={event => setFont(event.target.value as InterfaceFont)}>
        <option value="geist">Geist</option><option value="dm-sans">DM Sans</option>
      </select>
    </SettingRow>
    <div className="font-preview" aria-label="Interface font preview">
      <span className="font-preview-label">{font === 'geist' ? 'Geist' : 'DM Sans'}</span>
      <p>A little clarity for your day.</p>
      <span>Ideas, plans and the work that matters.</span>
      <div>Aa Bb Cc &nbsp; 0123456789 &nbsp; <em>A fresh perspective.</em></div>
    </div>
    <SettingRow label="Code theme" htmlFor="code-theme" description="Syntax colors for editors, diffs and code blocks in conversations.">
      <select id="code-theme" value={theme} onChange={event => setTheme(event.target.value as CodeTheme)}>
        {Object.entries(codeThemeNames).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
      </select>
    </SettingRow>
    <div className="settings-code-preview"><CodeBlock text={preview} language="javascript" /></div>
    <section className="settings-section" aria-labelledby="aurora-settings-heading">
      <h3 id="aurora-settings-heading">Code auroras</h3>
      <p className="settings-section-description">Choose which background glows appear in Code conversations.</p>
      {auroras.map(([variant, label, description]) => <SettingRow key={variant} label={label} description={description} htmlFor={`aurora-${variant}`}>
        <input id={`aurora-${variant}`} className="settings-toggle" type="checkbox" role="switch"
          checked={preferences[variant]} onChange={event => setEnabled(variant, event.target.checked)} />
      </SettingRow>)}
    </section>
  </>;
}
