const rootFiles = new Set(['package.json', 'build.json', 'LICENSE']);
const assets = new Set(['icon.ico', 'icon.icns', 'icon.png', 'README.md', 'thinking-orbs-LICENSE.txt']);

function archiveFiles(header) {
  const files = new Set();
  function walk(node, parent = '') {
    for (const [name, child] of Object.entries(node.files ?? {})) {
      const entry = parent ? `${parent}/${name}` : name;
      if (!/^(dist|dist-main|assets)(\/|$)/.test(entry) && !['package.json', 'build.json', 'LICENSE'].includes(entry))
        throw Error(`Unexpected installer entry: ${entry}`);
      if (name.startsWith('.') || /[\\/]/.test(name) || ['node_modules', 'src'].includes(name) || /\.(map|tsx?|jsx)$/.test(name) || child.link || child.unpacked)
        throw Error(`Unbundled installer entry: ${entry}`);
      if (child.files) walk(child, entry);
      else {
        const allowed = rootFiles.has(entry)
          || /^dist-main\/(main|preload)\.cjs$/.test(entry)
          || entry === 'dist/index.html'
          || (/^assets\//.test(entry) && assets.has(name) && entry === `assets/${name}`)
          || /^dist\/licenses\/[\w.-]+\.txt$/.test(entry)
          || /^dist\/assets\/[\w.-]+-[\w-]{8}\.(js|css|svg|png|ico|woff2?|ttf)$/.test(entry);
        if (!allowed || /\.(test|spec)[.-]/i.test(name)) throw Error(`Unexpected installer payload: ${entry}`);
        files.add(entry);
      }
    }
  }
  walk(header);
  for (const required of ['package.json', 'build.json', 'LICENSE', 'dist/index.html', 'dist-main/main.cjs', 'dist-main/preload.cjs'])
    if (!files.has(required)) throw Error(`Missing installer entry: ${required}`);
  return files;
}

/** Fail before signing if the bundler accidentally ships workspace files. */
export function verifyInstallerArchive(header) {
  return archiveFiles(header).size;
}

// High-confidence leak checks, not a proof that arbitrary secrets are absent.
// Never include the matched value in build logs.
export async function verifyInstallerContents(header, readFile) {
  const files = archiveFiles(header);
  for (const file of files) {
    const text = (await readFile(file)).toString('utf8');
    const leaks = [
      ['private key', /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----/],
      ['GitHub credential', /\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{40,})\b/],
      ['service credential', /\bsk_(?:live|test)_[A-Za-z0-9]{20,}\b/],
      ['AWS access key', /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/],
      ['inline source map', /(?:\/\/[#@]|\/\*[#@])\s*sourceMappingURL\s*=\s*data:/],
    ];
    for (const [kind, pattern] of leaks) {
      if (pattern.test(text)) throw Error(`Possible ${kind} in installer payload: ${file}`);
    }
  }
  return files.size;
}
