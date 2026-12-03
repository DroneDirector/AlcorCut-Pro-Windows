// Sets the .exe icon + version info without wine (pure-JS PE resource editing).
const fs = require('fs');
const path = require('path');
const ResEdit = require('resedit');

exports.default = async function afterPack(ctx) {
  if (ctx.electronPlatformName !== 'win32') return;
  const info = ctx.packager.appInfo;
  const exe = path.join(ctx.appOutDir, `${info.productFilename}.exe`);
  const icoPath = [path.join(ctx.outDir, '.icon-ico', 'icon.ico'), path.join(__dirname, 'icon.ico')].find((p) => fs.existsSync(p));
  const exeData = ResEdit.NtExecutable.from(fs.readFileSync(exe));
  const res = ResEdit.NtExecutableResource.from(exeData);
  if (icoPath) {
    const ico = ResEdit.Data.IconFile.from(fs.readFileSync(icoPath));
    const groups = ResEdit.Resource.IconGroupEntry.fromEntries(res.entries);
    const id = groups.length ? groups[0].id : 1, lang = groups.length ? groups[0].lang : 1033;
    ResEdit.Resource.IconGroupEntry.replaceIconsForResource(res.entries, id, lang, ico.icons.map((i) => i.data));
  }
  const vi = ResEdit.Resource.VersionInfo.fromEntries(res.entries)[0];
  if (vi) {
    const [a, b, c] = info.version.split('.').map((n) => parseInt(n, 10) || 0);
    vi.setFileVersion(a, b, c, 0, 1033); vi.setProductVersion(a, b, c, 0, 1033);
    vi.setStringValues({ lang: 1033, codepage: 1200 }, {
      FileDescription: info.productName, ProductName: info.productName, CompanyName: 'Pixel Norma',
      LegalCopyright: 'Copyright (c) 2026 Pixel Norma', OriginalFilename: `${info.productFilename}.exe`, InternalName: info.productName
    });
    vi.outputToResourceEntries(res.entries);
  }
  res.outputResource(exeData);
  fs.writeFileSync(exe, Buffer.from(exeData.generate()));
};
