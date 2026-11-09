import { Modal } from './ui';
import { CodeBlock } from './CodeBlock';
import { useCodeTheme } from './CodeTheme';
import { codeThemeNames, type CodeTheme } from './codeThemes';

const preview =
  '// Pick up where you left off.\nconst greeting = "Hello, Lucidity";\nexport function resume(attempt = 1) {\n  return { greeting, attempt };\n}';

export function AppearanceSettings({ onClose }: { onClose: () => void }) {
  const { theme, setTheme } = useCodeTheme();
  return (
    <Modal title="Settings" className="appearance-settings" onClose={onClose}>
      <section
        className="appearance-content"
        aria-labelledby="appearance-heading"
      >
        <h3 id="appearance-heading">Appearance</h3>
        <label htmlFor="code-theme">
          Code theme
          <select
            id="code-theme"
            value={theme}
            onChange={(event) => setTheme(event.target.value as CodeTheme)}
          >
            {Object.entries(codeThemeNames).map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
        </label>
        <p>
          Applies to editors, diffs and code blocks in conversations. Saved on
          this device.
        </p>
        <CodeBlock text={preview} language="javascript" />
      </section>
    </Modal>
  );
}
