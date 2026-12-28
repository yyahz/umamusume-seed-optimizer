import fs from 'node:fs/promises';
import {pathToFileURL} from 'node:url';

// Keep the text recognizer synchronous and independent of the support-card
// UI. Include only unambiguous restrictions, never game IDs or card data.
const roles = ['领跑', '跟前', '居中', '后追'];
export function guideScopes(skills) {
  const scopes = new Map();
  for (const {name, scope} of skills) {
    if (!name) continue;
    const matches = String(scope).split(/[,，]\s*/).filter(part => roles.includes(part));
    const role = matches.length === 1 ? matches[0] : null;
    if (!scopes.has(name)) scopes.set(name, role);
    else if (scopes.get(name) !== role) scopes.set(name, null);
  }
  const groups = roles.map(role => {
    const names = [...scopes].filter(([, value]) => value === role).map(([name]) => name).sort();
    if (!names.length) throw new Error('No skills with scope ' + role);
    return '    ' + JSON.stringify([role, names]);
  });
  const green = [...new Set(skills.filter(s => s.color === 'green').map(s => s.name))].sort();
  if (!green.length) throw new Error('No green skills in the catalog');
  return '  const TABLE_GREEN_SKILLS = new Set(' + JSON.stringify(green) + ');\n'
    + '  const TABLE_SKILL_SCOPES = [\n' + groups.join(',\n') + '\n  ];';
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const input = new URL('../hint-finder/data/cn.json', import.meta.url);
  const output = new URL('../factor-recognizer.js', import.meta.url);
  const source = await fs.readFile(output, 'utf8');
  const marker = /^  const TABLE_GREEN_SKILLS = [^\n]*\n  const TABLE_SKILL_SCOPES = \[\r?\n[\s\S]*?^  \];/m;
  if (!marker.test(source)) throw new Error('Missing skill table scope data');
  const generated = guideScopes(JSON.parse(await fs.readFile(input, 'utf8')).skills);
  const updated = source.replace(marker, () => generated.replaceAll('\n', source.includes('\r\n') ? '\r\n' : '\n'));
  if (updated !== source) await fs.writeFile(output, updated);
}
