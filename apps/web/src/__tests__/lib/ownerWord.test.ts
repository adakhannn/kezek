import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const repo = join(__dirname, '../../../../..');
const folders = ['apps/web/src/app/_components/i18n/dictionaries', 'apps/mobile/src/i18n/dictionaries'];

// The one who runs a place is «владелец», «ээси»: so the cabinet and the guides call them, and the role of a manager was retired on 18 December 2026.
test.each(folders)('%s: nobody is sent to a «руководитель» or a «менеджер»', (folder) => {
    const files = readdirSync(join(repo, folder)).filter((name) => name.endsWith('.ts'));
    expect(files.length).toBeGreaterThan(20);
    const lines = files.flatMap((name) => readFileSync(join(repo, folder, name), 'utf8').split(/\r?\n/)
        .filter((line) => /руководител|жетекчи|менеджер/iu.test(line) && !/^\s*(?:\/\/|\*|\/\*)/.test(line))
        .map((line) => `${name}: ${line.trim()}`));
    expect(lines).toEqual([]);
});
