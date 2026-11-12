/** Fail before signing if the bundler accidentally ships workspace files. */
export function verifyInstallerArchive(header) {
  const files = new Set();
  function walk(node, parent = '') {
    for (const [name, child] of Object.entries(node.files ?? {})) {
      const entry = parent ? `${parent}/${name}` : name;
      if (!/^(dist|dist-main|assets)(\/|$)/.test(entry) && !['package.json', 'build.json', 'LICENSE'].includes(entry))
        throw Error(`Unexpected installer entry: ${entry}`);
      if (name.startsWith('.') || ['node_modules', 'src'].includes(name) || /\.(map|tsx?|jsx)$/.test(name) || child.link || child.unpacked)
        throw Error(`Unbundled installer entry: ${entry}`);
      if (child.files) walk(child, entry);
      else files.add(entry);
    }
  }
  walk(header);
  for (const required of ['package.json', 'build.json', 'LICENSE', 'dist/index.html', 'dist-main/main.cjs', 'dist-main/preload.cjs'])
    if (!files.has(required)) throw Error(`Missing installer entry: ${required}`);
  return files.size;
}
