// Lets electron-builder produce the NSIS uninstaller on Linux/macOS without wine,
// using its built-in pure-JS UninstallerReader (normally only used on macOS Catalina+).
const fs = require('fs');
const f = require.resolve('app-builder-lib/out/targets/nsis/NsisTarget.js');
let s = fs.readFileSync(f, 'utf8');
if (!s.includes('/*reelix-nowine*/')) {
  s = s.replace('if ((0, macosVersion_1.isMacOsCatalina)()) {', 'if (/*reelix-nowine*/ process.platform !== "win32" || (0, macosVersion_1.isMacOsCatalina)()) {');
  fs.writeFileSync(f, s);
  console.log('patched NsisTarget for wine-free builds');
}
