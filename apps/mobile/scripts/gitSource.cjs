const { execFileSync } = require('child_process');

/**
 * The branch and commit a checkout is on, for the Settings stamp. app.config.ts bakes it into
 * release builds and OTA updates; Metro serves it to dev builds, whose embedded config is from
 * the last native build. Null outside a git checkout (EAS uploads no history).
 */
function gitSource(cwd) {
  const git = (...args) =>
    execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  try {
    return {
      branch: git('rev-parse', '--abbrev-ref', 'HEAD'),
      commit: git('rev-parse', '--short', 'HEAD'),
      edited: git('status', '--porcelain', '--untracked-files=no').length > 0,
    };
  } catch {
    return null;
  }
}

module.exports = { gitSource };
