import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { packager } from '@electron/packager';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));

const platform = process.env.PLATFORM || 'darwin';
const arch = process.env.ARCH || 'arm64';
const outDir = path.join(root, 'dist');
const electronPkg = JSON.parse(
  fs.readFileSync(path.join(root, 'node_modules', 'electron', 'package.json'), 'utf8')
);

fs.rmSync(outDir, { recursive: true, force: true });

const iconPath = path.join(root, 'build', 'icon.icns');
const options = {
  dir: root,
  out: outDir,
  name: 'AntSword-Loader',
  appBundleId: 'com.github.antsword.loader',
  appCategoryType: 'public.app-category.developer-tools',
  appVersion: pkg.version,
  buildVersion: pkg.version,
  platform,
  arch,
  electronVersion: electronPkg.version,
  asar: true,
  prune: true,
  overwrite: true,
  extendInfo: {
    CFBundleDisplayName: 'AntSword-Loader',
    LSMinimumSystemVersion: '11.0',
    NSHighResolutionCapable: true
  },
  ignore: [
    /^\/dist($|\/)/,
    /^\/scripts($|\/)/,
    /^\/build($|\/)/,
    /^\/\.git($|\/)/,
    /^\/\.gitignore$/,
    /^\/README\.md$/
  ]
};
if (fs.existsSync(iconPath)) {
  options.icon = iconPath;
}

console.log(`Packaging AntSword-Loader for ${platform}-${arch} (Electron ${electronPkg.version})...`);
const appPaths = await packager(options);
const outputDir = appPaths[0];
const appPath = platform === 'darwin'
  ? path.join(outputDir, 'AntSword-Loader.app')
  : outputDir;
console.log(`Packaged: ${appPath}`);

if (platform === 'darwin') {
  console.log('Applying ad-hoc code signature...');
  execFileSync('codesign', ['--force', '--deep', '--sign', '-', appPath], {
    stdio: 'inherit'
  });

  const archInfo = execFileSync('file', [path.join(appPath, 'Contents', 'MacOS', 'AntSword-Loader')], {
    encoding: 'utf8'
  });
  console.log(archInfo.trim());

  const zipName = `AntSword-Loader-v${pkg.version}-${platform}-${arch}.zip`;
  const zipPath = path.join(outDir, zipName);
  fs.rmSync(zipPath, { force: true });
  execFileSync('ditto', [
    '-c',
    '-k',
    '--sequesterRsrc',
    '--keepParent',
    appPath,
    zipPath
  ]);
  console.log(`Archive: ${zipPath}`);
}
