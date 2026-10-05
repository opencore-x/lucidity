const { withDangerousMod } = require('expo/config-plugins');
const fs = require('node:fs');
const path = require('node:path');
module.exports = config => withDangerousMod(config, ['ios', async value => {
  const file = path.join(value.modRequest.platformProjectRoot, 'Podfile');
  let source = fs.readFileSync(file, 'utf8');
  if (!source.includes("pod 'simdjson'")) {
    source = source.replace(/(target ['"][^'"]+['"] do)/, "$1\n  pod 'simdjson', path: '../node_modules/@nozbe/simdjson', modular_headers: true");
    fs.writeFileSync(file, source);
  }
  return value;
}]);
